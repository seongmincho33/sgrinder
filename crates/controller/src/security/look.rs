//! Agent side of the security check: looks at each server and reports what it saw. What
//! it means is worked out on the controller ([`super::findings`]).
//!
//! For one server: at most 19 small GETs to the tested port, 3 TLS connections, and one
//! connection attempt to each of [`DOORS`], at most 10 a second.

use super::tls::{self, TlsFacts};
use super::CheckRequest;
use crate::discovery::net::{is_loopback, is_private, Cidr, Vantage};
use crate::discovery::presence::Answer;
use crate::discovery::{scan, Reach, Service};
use reqwest::header::{HeaderMap, LOCATION, SET_COOKIE};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;
use tokio::net::TcpStream;

/// Ports that neighbours of a web server rarely need. Nothing is sent to them.
pub const DOORS: [u16; 16] = [
    21, 23, 445, 1433, 2375, 2379, 3306, 3389, 5432, 5900, 6379, 9200, 10250, 11211, 15672, 27017,
];
const DOOR_PAUSE: Duration = Duration::from_millis(100);
const CONNECT_TIMEOUT: Duration = Duration::from_millis(if cfg!(windows) { 2500 } else { 1000 });
/// Longest look at one server. One that answers normally takes about 5 s.
pub const SITE_LIMIT: Duration = Duration::from_secs(60);

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Site {
    /// `scheme://host[:port]`
    pub origin: String,
    /// A page to read if the server has no home page.
    #[serde(default)]
    pub path: Option<String>,
}

/// Where the server is, seen from the agent.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Place {
    /// A private address: next to the agent.
    Private,
    /// The agent's own computer. What others can reach can't be told from there.
    SameComputer,
    /// A container network, or the computer that runs Docker.
    Docker,
    Public,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CookieFacts {
    /// Never the value.
    pub name: String,
    pub http_only: bool,
    pub secure: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct WebFacts {
    pub status: u16,
    pub html: bool,
    pub hsts: bool,
    pub nosniff: bool,
    pub csp: bool,
    /// Framing is limited, by either of the two headers for it.
    pub framing: bool,
    pub cookies: Vec<CookieFacts>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SiteFacts {
    pub origin: String,
    pub address: IpAddr,
    pub place: Place,
    /// Open ones of [`DOORS`]. `None`: not looked at.
    pub doors: Option<Vec<u16>>,
    /// The site was reached over HTTPS, directly or because HTTP sends visitors there.
    pub https: bool,
    pub tls: Option<TlsFacts>,
    pub web: Option<WebFacts>,
    pub service: Option<Service>,
}

impl Site {
    /// Lower case, without a final dot.
    pub fn host(&self) -> String {
        let u = Url::parse(&self.origin).ok();
        let h = u.as_ref().and_then(|u| u.host_str()).unwrap_or_default();
        h.trim_end_matches('.').to_ascii_lowercase()
    }
}

pub async fn run(req: CheckRequest, from: Vantage) -> Result<SiteFacts, String> {
    tokio::time::timeout(SITE_LIMIT, look(&req.site, req.ip, &from))
        .await
        .unwrap_or_else(|_| Err("The server answered too slowly".into()))
}

/// `None`: an address that is no server of one's own, such as a cloud's metadata service.
pub(crate) fn place(ip: IpAddr, from: &Vantage) -> Option<Place> {
    match ip {
        IpAddr::V4(ip) => {
            if ip.is_loopback() {
                Some(Place::SameComputer)
            } else if ip.is_link_local()
                || ip.is_unspecified()
                || ip.is_broadcast()
                || ip.is_multicast()
            {
                None
            } else if !is_private(&Cidr::new(ip, 32)) {
                Some(Place::Public)
            } else if from.own.contains(&ip) {
                Some(Place::SameComputer)
            } else if from.reach(ip) == Reach::Network {
                Some(Place::Private)
            } else {
                Some(Place::Docker)
            }
        }
        IpAddr::V6(ip) => {
            if let Some(v4) = ip.to_ipv4_mapped() {
                place(v4.into(), from)
            } else if ip.is_loopback() {
                Some(Place::SameComputer)
            } else if ip.is_unspecified() || ip.is_multicast() || ip.is_unicast_link_local() {
                None
            } else if ip.is_unique_local() {
                Some(Place::Private)
            } else {
                Some(Place::Public)
            }
        }
    }
}

async fn resolve(host: &str, port: u16) -> Result<IpAddr, String> {
    let host = host.trim_matches(['[', ']']);
    if let Ok(ip) = host.parse() {
        return Ok(ip);
    }
    let found: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
        .await
        .map(Iterator::collect)
        .unwrap_or_default();
    // Development servers often listen on only one of 127.0.0.1 and ::1.
    if is_loopback(host) {
        for a in &found {
            if knock(*a).await == Answer::Open {
                return Ok(a.ip());
            }
        }
    }
    found
        .iter()
        .find(|a| a.is_ipv4())
        .or(found.first())
        .map(SocketAddr::ip)
        .ok_or_else(|| "The agent can't find the address of this name".into())
}

async fn knock(to: SocketAddr) -> Answer {
    Answer::of(&tokio::time::timeout(Duration::from_secs(3), TcpStream::connect(to)).await)
}

/// Why nothing came back, in words that say what to do. `moved`: a Docker agent looked at
/// its computer instead of `localhost`.
async fn why_silent(at: SocketAddr, moved: bool) -> String {
    let (ip, port) = (at.ip(), at.port());
    let answer = knock(at).await;
    if moved && answer != Answer::Open {
        return format!("This agent runs in Docker and looked at the computer around it ({ip}), but couldn't reach port {port} there. Check that the server is running, or choose an agent that runs outside Docker");
    }
    match answer {
        Answer::Refused => format!("Nothing is listening on port {port} of {ip}. Check that the server is running and that the port is right"),
        Answer::Silent => format!("Nothing came back from {ip} on port {port}. The server may be off, or a firewall may block this agent"),
        Answer::Unreachable => format!("The agent can't get to {ip}. That computer may be off or on another network, or a firewall says no"),
        Answer::Open => format!("Port {port} of {ip} is open, but no web page came back. Check whether the address needs https:// or another port"),
    }
}

async fn look(site: &Site, ip: Option<IpAddr>, from: &Vantage) -> Result<SiteFacts, String> {
    let mut url = Url::parse(&site.origin).map_err(|e| e.to_string())?;
    let host = url.host_str().unwrap_or_default().to_string();
    let port = url.port_or_known_default().unwrap_or(80);
    let asked = ip.map_or_else(|| host.clone(), |ip| ip.to_string());
    // The person means their computer, not the container this agent is in.
    let moved = from.docker_host && is_loopback(&asked);
    let ip = match ip {
        _ if moved => from.localhost().ok_or(
            "This agent runs in Docker, where localhost is only its own container, and it can't reach the computer around it. Choose an agent that runs outside Docker",
        )?,
        Some(ip) => ip,
        None => resolve(&host, port).await?,
    };
    let place = place(ip, from).ok_or("This address is not checked")?;
    let mut f = SiteFacts {
        origin: site.origin.clone(),
        address: ip,
        place,
        doors: None,
        https: false,
        tls: None,
        web: None,
        service: None,
    };

    // Every request goes to the address judged above, whatever the name says later.
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .connect_timeout(Duration::from_secs(2))
        .redirect(reqwest::redirect::Policy::none())
        .tls_danger_accept_invalid_certs(true)
        .no_proxy()
        .resolve(&host, SocketAddr::new(ip, 0))
        .user_agent(concat!(
            "sgrinder-security-check/",
            env!("CARGO_PKG_VERSION")
        ))
        .build()
        .map_err(|e| format!("Couldn't create the HTTP client: {e}"))?;

    let mut home = scan::get(&client, url.as_str(), scan::BODY_LIMIT).await;
    if let Some(next) = home.as_ref().ok().and_then(|r| to_https(&url, &r.headers)) {
        url = next;
        home = scan::get(&client, url.as_str(), scan::BODY_LIMIT).await;
    }
    f.https = url.scheme() == "https";
    let port = url.port_or_known_default().unwrap_or(80);
    if f.https {
        f.tls = tls::look(&host, SocketAddr::new(ip, port)).await;
    }
    // A pointer elsewhere, or an error page, says little about the settings of real pages.
    if let Some(path) = &site.path {
        if !home.as_ref().is_ok_and(|r| (200..300).contains(&r.status)) {
            if let Ok(u) = url.join(path) {
                let page = scan::get(&client, u.as_str(), scan::BODY_LIMIT).await;
                if page.as_ref().is_ok_and(|r| (200..300).contains(&r.status)) {
                    home = page;
                }
            }
        }
    }
    match home {
        Ok(r) => {
            let mut svc = Service::new(ip.to_string(), port);
            svc.scheme = url.scheme().into();
            svc.base_url = url.as_str().trim_end_matches('/').into();
            svc.status = Some(r.status);
            svc.title = scan::html_title(&r.body);
            svc.content_type = r.content_type;
            svc.latency_ms = Some(scan::round1(r.latency_ms));
            svc.server = r.server;
            svc.software = r.software;
            // The agent can't tell who else reaches its own computer or a container.
            svc.reach = match place {
                Place::Private | Place::Public => Reach::Network,
                Place::SameComputer | Place::Docker => Reach::DockerHost,
            };
            f.web = Some(web_facts(r.status, &r.headers));
            scan::look_inside(&client, &mut svc).await;
            // The document itself is of no use here, and can be large.
            if let Some(d) = &mut svc.openapi {
                d.endpoints.clear();
            }
            f.service = Some(svc);
        }
        Err(_) if f.tls.is_none() => {
            return Err(why_silent(SocketAddr::new(ip, port), moved).await);
        }
        Err(_) => {}
    }
    // Loopback shows ports that nobody else can reach, and a public address is off limits.
    if !ip.is_loopback() && place != Place::Public {
        f.doors = Some(open_doors(ip, port).await);
    }
    Ok(f)
}

/// Where HTTP sends its visitors, if that is HTTPS on the same host.
fn to_https(url: &Url, headers: &HeaderMap) -> Option<Url> {
    let next = url.join(headers.get(LOCATION)?.to_str().ok()?).ok()?;
    if url.scheme() != "http" || next.scheme() != "https" || next.host_str() != url.host_str() {
        return None;
    }
    let mut origin = next;
    origin.set_path("/");
    origin.set_query(None);
    origin.set_fragment(None);
    let _ = origin.set_username("");
    let _ = origin.set_password(None);
    Some(origin)
}

async fn open_doors(ip: IpAddr, tested: u16) -> Vec<u16> {
    let mut set = tokio::task::JoinSet::new();
    for port in DOORS.into_iter().filter(|p| *p != tested) {
        set.spawn(async move {
            let c = TcpStream::connect((ip, port));
            let open = matches!(tokio::time::timeout(CONNECT_TIMEOUT, c).await, Ok(Ok(_)));
            open.then_some(port)
        });
        tokio::time::sleep(DOOR_PAUSE).await;
    }
    let mut open: Vec<u16> = set.join_all().await.into_iter().flatten().collect();
    open.sort_unstable();
    open
}

fn web_facts(status: u16, h: &HeaderMap) -> WebFacts {
    let text = |n: &str| {
        h.get_all(n)
            .iter()
            .filter_map(|v| v.to_str().ok())
            .collect::<Vec<_>>()
            .join(",")
            .to_ascii_lowercase()
    };
    let csp = text("content-security-policy");
    WebFacts {
        status,
        html: text("content-type").contains("text/html"),
        hsts: !text("strict-transport-security").is_empty(),
        nosniff: text("x-content-type-options").contains("nosniff"),
        framing: !text("x-frame-options").is_empty() || csp.contains("frame-ancestors"),
        csp: !csp.is_empty(),
        cookies: h
            .get_all(SET_COOKIE)
            .iter()
            .filter_map(|v| v.to_str().ok())
            .take(20)
            .map(cookie)
            .collect(),
    }
}

fn cookie(line: &str) -> CookieFacts {
    let mut parts = line.split(';').map(str::trim);
    let first = parts.next().unwrap_or_default();
    let name = first.split('=').next().unwrap_or_default();
    let marks: Vec<String> = parts.map(str::to_ascii_lowercase).collect();
    CookieFacts {
        name: name.chars().take(40).collect(),
        http_only: marks.iter().any(|m| m == "httponly"),
        secure: marks.iter().any(|m| m == "secure"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::discovery::flaws;
    use axum::routing::get;

    #[test]
    fn places() {
        let from = Vantage {
            own: vec!["10.0.1.5".parse().unwrap()],
            ..Default::default()
        };
        let p = |s: &str| place(s.parse().unwrap(), &from);
        assert_eq!(p("10.0.1.7"), Some(Place::Private));
        assert_eq!(p("10.0.1.5"), Some(Place::SameComputer));
        assert_eq!(p("127.0.0.1"), Some(Place::SameComputer));
        assert_eq!(p("8.8.8.8"), Some(Place::Public));
        assert_eq!(p("fd00::1"), Some(Place::Private));
        assert_eq!(p("169.254.169.254"), None);
        assert_eq!(p("::ffff:169.254.169.254"), None);
    }

    #[test]
    fn follows_only_to_https_on_the_same_host() {
        let url = Url::parse("http://a.test:8080/").unwrap();
        let to = |l: &str| {
            let mut h = HeaderMap::new();
            h.insert(LOCATION, l.parse().unwrap());
            to_https(&url, &h).map(|u| u.to_string())
        };
        assert_eq!(
            to("https://a.test/login?x=1").as_deref(),
            Some("https://a.test/")
        );
        assert_eq!(to("https://b.test/"), None);
        assert_eq!(to("/login"), None);
    }

    #[test]
    fn keeps_cookie_names_but_never_values() {
        let c = cookie("SESSION=secret-value; Path=/; HttpOnly");
        assert!(c.http_only && !c.secure);
        assert!(!serde_json::to_string(&c).unwrap().contains("secret-value"));
    }

    fn ask(origin: String, ip: Option<&str>) -> CheckRequest {
        CheckRequest {
            check_id: "c".into(),
            site: Site { origin, path: None },
            ip: ip.map(|s| s.parse().unwrap()),
        }
    }

    #[tokio::test]
    async fn says_why_there_was_no_answer() {
        // Free a port again, so that nothing listens there.
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        drop(l);
        let why =
            |origin: String, ip, from| async move { run(ask(origin, ip), from).await.unwrap_err() };
        let local = || format!("http://localhost:{port}");
        assert!(why(local(), None, Vantage::default())
            .await
            .starts_with("Nothing is listening on port"));

        // A port that takes the connection and hangs up.
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let open = l.local_addr().unwrap().port();
        tokio::spawn(async move { while l.accept().await.is_ok() {} });
        assert!(
            why(format!("http://localhost:{open}"), None, Vantage::default())
                .await
                .contains("is open, but no web page")
        );

        // In a container, `localhost` is the computer around it, or nothing at all.
        let docker = |computer: Vec<std::net::Ipv4Addr>| Vantage {
            docker_host: true,
            computer,
            ..Default::default()
        };
        for ip in [None, Some("127.0.0.1")] {
            assert!(why(local(), ip, docker(vec![]))
                .await
                .contains("only its own container"));
        }
        let host = docker(vec!["127.0.0.9".parse().unwrap()]);
        assert!(why(local(), None, host).await.contains("(127.0.0.9)"));
    }

    /// A Docker agent asked for `localhost` checks the computer around it.
    /// Only Linux has all of 127.0.0.0/8 without setting it up.
    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn localhost_from_docker() {
        let l = tokio::net::TcpListener::bind("127.0.0.9:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        let app = axum::Router::new().route("/", get(|| async { "hello" }));
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        let from = Vantage {
            docker_host: true,
            computer: vec!["127.0.0.9".parse().unwrap()],
            ..Default::default()
        };
        let f = run(ask(format!("http://localhost:{port}"), None), from)
            .await
            .unwrap();
        assert_eq!(f.address.to_string(), "127.0.0.9");
        assert_eq!(f.web.unwrap().status, 200);
    }

    /// A server without a home page is read through the page that was named. Loopback gets
    /// no port check.
    #[tokio::test]
    async fn looks_at_a_local_server() {
        let app = axum::Router::new().route(
            "/items",
            get(|| async { ([("server", "nginx/1.18.0"), ("set-cookie", "sid=1")], "[]") }),
        );
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        let ask = |origin: String, path: &str, ip: Option<&str>| CheckRequest {
            check_id: "c".into(),
            site: Site {
                origin,
                path: Some(path.into()),
            },
            ip: ip.map(|s| s.parse().unwrap()),
        };
        let from = Vantage::default;
        let shop = ask(
            format!("http://shop.test:{port}"),
            "/items",
            Some("127.0.0.1"),
        );
        let f = run(shop, from()).await.unwrap();
        assert_eq!(f.place, Place::SameComputer);
        assert!(f.doors.is_none() && f.tls.is_none());
        let web = f.web.as_ref().unwrap();
        assert_eq!((web.status, web.cookies.len()), (200, 1));
        assert_eq!(
            f.service.as_ref().unwrap().software,
            flaws::from_header("nginx/1.18.0")
        );
        // A cloud's metadata service, by address or behind a pinned name.
        let meta = "169.254.169.254";
        for r in [
            ask(format!("http://{meta}"), "/", None),
            ask("http://shop.test".into(), "/", Some(meta)),
        ] {
            assert!(run(r, from()).await.is_err());
        }
    }
}
