//! Agent side of the connection check: walks the way to a server one step at a time and
//! tells the controller after each, then tries again a few times.
//!
//! It works on its own sockets instead of an HTTP client, so that each step can be timed
//! and told apart. Every try is a new connection with one GET.

use super::{Code, Event, Hop, Note, Path, Stage, Step, Try};
use crate::connection::CheckRequest;
use crate::discovery::net::Vantage;
use crate::discovery::presence::Answer;
use crate::discovery::scan::{html_title, round1};
use crate::security::{look::place, tls, tls::Trust};
use bytes::Bytes;
use http_body_util::{BodyExt, Empty};
use hyper::body::Incoming;
use hyper::client::conn::http1::{self, SendRequest};
use hyper::header::{CONTENT_TYPE, HOST, LOCATION, SERVER, USER_AGENT};
use hyper::{Request, Response};
use hyper_util::rt::TokioIo;
use reqwest::Url;
use sgrinder_engine::http::tls as engine_tls;
use std::future::Future;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_rustls::rustls::{self, ClientConfig};
use tokio_rustls::TlsConnector;

const NAME_TIMEOUT: Duration = Duration::from_secs(5);
/// Long enough for a first packet that got lost, which is sent again after 1 and 3 s.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const TLS_TIMEOUT: Duration = Duration::from_secs(5);
const REPLY_TIMEOUT: Duration = Duration::from_secs(10);
/// Longest walk, redirects included.
pub const PATH_LIMIT: Duration = Duration::from_secs(90);
const MAX_HOPS: usize = 5;
/// Addresses of one name that are looked at.
const MAX_ADDRESSES: usize = 4;
const BODY_LIMIT: usize = 512 << 10;
/// A certificate that runs out sooner than this is worth a word.
const EXPIRES_SOON: i64 = 14 * 86_400;
/// Tries when the walk itself got no answer: enough to tell "always" from "sometimes".
const TRIES_WHEN_DOWN: u32 = 5;

/// Pause between the starts of two tries.
fn pause(tries: u32) -> Duration {
    Duration::from_millis(if tries <= super::QUICK { 500 } else { 1000 })
}

/// Longest time for all tries. Slow ones can take many seconds each.
pub fn tries_limit(tries: u32) -> Duration {
    pause(tries) * tries * 2 + Duration::from_secs(30)
}

pub async fn run(req: CheckRequest, from: Vantage, send: impl Fn(Event)) {
    let relayed = behind_docker_desktop(&from);
    let walk = walk(&req, &from, relayed, &send);
    let path = match tokio::time::timeout(PATH_LIMIT, walk).await {
        Ok(Ok(p)) => p,
        Ok(Err(why)) => return send(Event::Done { error: Some(why) }),
        Err(_) => {
            return send(Event::Done {
                error: Some("The server answered too slowly".into()),
            })
        }
    };
    if let Ok(url) = Url::parse(&path.full_url) {
        let answered = path.path.seen.status.is_some();
        let n = if answered {
            req.tries
        } else {
            req.tries.min(TRIES_WHEN_DOWN)
        };
        let tries = repeat(&url, path.ip, n, pause(req.tries), &from, relayed, &send);
        let _ = tokio::time::timeout(tries_limit(req.tries), tries).await;
    }
    send(Event::Done { error: None })
}

/// Docker Desktop and OrbStack answer connections themselves and pass them on, so what
/// the system tells about a connection is about the way to them.
fn behind_docker_desktop(from: &Vantage) -> bool {
    let kernel = std::fs::read_to_string("/proc/version").unwrap_or_default();
    let kernel = kernel.to_ascii_lowercase();
    from.docker_host && ["linuxkit", "orbstack"].iter().any(|k| kernel.contains(k))
}

struct Walked {
    path: Path,
    /// With its query, which is not reported.
    full_url: String,
    /// What it connected to instead of what the name leads to.
    ip: Option<IpAddr>,
}

/// Goes to the server and follows it wherever it sends visitors.
async fn walk(
    req: &CheckRequest,
    from: &Vantage,
    relayed: bool,
    send: &impl Fn(Event),
) -> Result<Walked, String> {
    let mut url = Url::parse(&req.url).map_err(|e| e.to_string())?;
    let first_host = url.host_str().map(str::to_string);
    let mut hops: Vec<Hop> = vec![];
    let mut visited = vec![url.clone()];
    loop {
        let mut path = Path {
            url: shown(&url),
            hops: hops.clone(),
            ..Default::default()
        };
        if relayed {
            path.notes.push(Note::DockerBetween);
        }
        let pinned = req.ip.is_some() && url.host_str() == first_host.as_deref();
        let ip = req.ip.filter(|_| pinned);
        let instead = instead_of_localhost(&url, ip, from).await;
        if instead.is_some() {
            path.notes.push(Note::DockerHost);
        }
        let ip = ip.or(instead);
        let next = steps(&url, ip, req.expect.as_deref(), from, &mut path, send).await?;
        // `localhost` can be 127.0.0.1 and ::1, and servers often listen on just one of them.
        let only = path.seen.address.filter(IpAddr::is_loopback);
        let Some((status, to)) = next else {
            return Ok(Walked {
                path,
                full_url: url.into(),
                ip: ip.or(only),
            });
        };
        if visited.contains(&to) || hops.len() == MAX_HOPS {
            path.stages.retain(|s| s.step < Step::Answer);
            path.stages.push(Stage::new(Step::Answer, Code::Loop));
            path.stages
                .push(Stage::new(Step::Content, Code::NotReached));
            send(Event::Path(Box::new(path.clone())));
            return Ok(Walked {
                path,
                full_url: url.into(),
                ip: ip.or(only),
            });
        }
        hops.push(Hop {
            from: shown(&url),
            status,
            to: shown(&to),
        });
        visited.push(to.clone());
        url = to;
    }
}

/// Inside a container, `localhost` is the container itself, which nobody means. This is the
/// computer that runs Docker, if the address leads to `localhost`.
async fn instead_of_localhost(url: &Url, pin: Option<IpAddr>, from: &Vantage) -> Option<IpAddr> {
    if pin.is_some() || !from.docker_host {
        return None;
    }
    let computer = *from.computer.first()?;
    let ips = resolve(&host(url)).await.ok()?;
    ips.iter()
        .all(IpAddr::is_loopback)
        .then_some(computer.into())
}

/// Without the query, which can hold keys.
fn shown(url: &Url) -> String {
    let mut u = url.clone();
    u.set_query(None);
    u.into()
}

fn host(url: &Url) -> String {
    let h = url.host_str().unwrap_or_default();
    h.trim_matches(['[', ']']).to_string()
}

/// The five steps for one address. Returns where the server sends visitors, if it does.
async fn steps(
    url: &Url,
    pin: Option<IpAddr>,
    expect: Option<&str>,
    from: &Vantage,
    path: &mut Path,
    send: &impl Fn(Event),
) -> Result<Option<(u16, Url)>, String> {
    let host = host(url);
    let port = url.port_or_known_default().unwrap_or(80);
    let tell = |p: &Path| send(Event::Path(Box::new(p.clone())));
    // The rest can't be reached any more.
    let stop = |p: &mut Path| {
        for step in Step::ALL.into_iter().skip(p.stages.len()) {
            p.stages.push(Stage::new(step, Code::NotReached));
        }
        tell(p);
    };
    tell(path);

    // 1. Name
    let literal = host.parse::<IpAddr>().ok();
    let ips = if let Some(ip) = pin.or(literal) {
        let code = if pin.is_none() || path.notes.contains(&Note::DockerHost) {
            Code::Literal
        } else {
            Code::Pinned
        };
        path.stages.push(Stage::new(Step::Name, code));
        vec![ip]
    } else {
        let t = Instant::now();
        match resolve(&host).await {
            Ok(ips) => {
                path.stages.push(Stage::new(Step::Name, Code::Ok).took(t));
                ips
            }
            Err((code, why)) => {
                path.stages
                    .push(Stage::new(Step::Name, code).took(t).detail(why));
                stop(path);
                return Ok(None);
            }
        }
    };
    let taken = path.notes.contains(&Note::DockerHost);
    if from.docker_host && !taken && ips.iter().all(IpAddr::is_loopback) {
        path.notes.push(Note::LocalhostInDocker);
    }
    for ip in &ips {
        // Such as a cloud's metadata service.
        path.place = Some(place(*ip, from).ok_or("This address is not checked")?);
    }
    path.seen.addresses = ips.iter().map(|ip| (*ip, None)).collect();
    tell(path);

    // 2. Port: all addresses at once, so that a dead one among them shows.
    let mut set = tokio::task::JoinSet::new();
    for (i, ip) in ips.iter().copied().enumerate() {
        set.spawn(async move {
            let t = Instant::now();
            (i, connect(SocketAddr::new(ip, port)).await, ms(t))
        });
    }
    let mut got = set.join_all().await;
    got.sort_by_key(|g| g.0);
    for (i, r, _) in &got {
        path.seen.addresses[*i].1 = Some(r.as_ref().map_or_else(|e| e.0, |_| Code::Ok));
    }
    let open = got.iter().position(|(_, r, _)| r.is_ok());
    let (i, r, took) = got.swap_remove(open.unwrap_or(0));
    let ip = ips[i];
    path.place = place(ip, from);
    path.seen.address = Some(ip);
    if !from.docker_host {
        path.seen.from = match &r {
            Ok(s) => s.local_addr().ok().map(|a| a.ip()),
            Err(_) => own_address(ip),
        };
    }
    let tcp = match r {
        Ok(s) => s,
        Err((code, why)) => {
            let mut stage = Stage::new(Step::Port, code).detail(why);
            stage.ms = Some(took);
            path.stages.push(stage);
            stop(path);
            return Ok(None);
        }
    };
    // Computers without IPv6 skip those addresses, so only the same kind counts.
    let dead = path
        .seen
        .addresses
        .iter()
        .any(|(a, c)| a.is_ipv4() == ip.is_ipv4() && c.is_some_and(|c| c != Code::Ok));
    let mut stage = Stage::new(Step::Port, if dead { Code::SomeDead } else { Code::Ok });
    stage.ms = Some(took);
    path.stages.push(stage);
    tell(path);

    // 3. Encryption
    let conn = if url.scheme() == "https" {
        let config = engine_tls::config(true).map_err(|e| e.to_string())?;
        let t = Instant::now();
        match encrypt(&host, tcp, config).await {
            Ok(s) => {
                let took = ms(t);
                let (_, c) = s.get_ref();
                path.seen.tls_version = c
                    .protocol_version()
                    .map(|v| format!("{v:?}").replace("TLSv1_", "TLS 1."));
                let chain = c.peer_certificates().unwrap_or_default().to_vec();
                let valid = chain.first().and_then(|c| tls::validity(c));
                path.seen.certificate = valid;
                let trust = tls::trust(&host, chain).await;
                let now = (crate::now_ms() / 1000) as i64;
                let mut stage = Stage::new(Step::Encryption, certificate(valid, trust, now));
                stage.ms = Some(took);
                path.stages.push(stage);
                open_http(s).await
            }
            Err((code, why)) => {
                path.stages
                    .push(Stage::new(Step::Encryption, code).took(t).detail(why));
                stop(path);
                return Ok(None);
            }
        }
    } else {
        path.stages.push(Stage::new(Step::Encryption, Code::Plain));
        open_http(tcp).await
    };
    tell(path);

    // 4. Answer
    let t = Instant::now();
    let answer = async {
        let mut c = conn?;
        let r = get(&mut c, url).await?;
        Ok::<_, Failure>((c, r))
    };
    let (mut conn, resp) = match answer.await {
        Ok(x) => x,
        Err((code, why)) => {
            path.stages
                .push(Stage::new(Step::Answer, code).took(t).detail(why));
            stop(path);
            return Ok(None);
        }
    };
    let took = ms(t);
    let status = resp.status().as_u16();
    let header = |n| {
        let v = resp.headers().get(n)?.to_str().ok()?;
        Some(v.chars().take(120).collect::<String>())
    };
    path.seen.status = Some(status);
    path.seen.server = header(SERVER);
    path.seen.content_type = header(CONTENT_TYPE);
    let to = resp.headers().get(LOCATION).and_then(|l| l.to_str().ok());
    let mut to = to
        .filter(|_| matches!(status, 301 | 302 | 303 | 307 | 308))
        .and_then(|l| url.join(l).ok())
        .filter(|u| matches!(u.scheme(), "http" | "https"));
    if let Some(u) = &mut to {
        u.set_fragment(None);
        let _ = u.set_username("");
        let _ = u.set_password(None);
    }
    let body = read(resp.into_body()).await;
    let (bytes, whole) = match &body {
        Ok((b, whole)) => (b.as_slice(), *whole),
        Err(_) => (&[][..], false),
    };
    let mut stage = Stage::new(Step::Answer, answered(status, url, bytes));
    if let (Err((code, why)), Code::Ok) = (&body, stage.code) {
        stage = Stage::new(Step::Answer, *code).detail(why.clone());
    }
    stage.ms = Some(took);
    let good = stage.code == Code::Ok;
    path.stages.push(stage);
    // Only a server that is really who it says is followed. A bad certificate must stay
    // the result, since programs stop there.
    let trusted = path.stages.iter().all(|s| s.state != super::State::Fail);
    if let Some(to) = to.filter(|_| trusted) {
        tell(path);
        return Ok(Some((status, to)));
    }

    // 5. Content
    if good && (200..300).contains(&status) {
        let kind = path.seen.content_type.clone().unwrap_or_default();
        path.seen.title = html_title(bytes);
        if path.seen.title.is_none() && !kind.contains("html") {
            path.seen.text = beginning(bytes);
        }
        let code = content(status, &kind, bytes, whole, expect);
        path.stages.push(Stage::new(Step::Content, code));
    } else {
        path.stages
            .push(Stage::new(Step::Content, Code::NotReached));
    }
    tell(path);

    // Whether the connection can be used again. Without that every request pays for a
    // new one.
    if whole {
        path.seen.keeps_open = Some(match conn.ready().await {
            Ok(()) => get(&mut conn, url).await.is_ok(),
            Err(_) => false,
        });
        tell(path);
    }
    Ok(None)
}

type Failure = (Code, String);

fn ms(since: Instant) -> f64 {
    round1(since.elapsed().as_secs_f64() * 1000.0)
}

impl Stage {
    fn took(mut self, since: Instant) -> Self {
        self.ms = Some(ms(since));
        self
    }

    fn detail(mut self, why: String) -> Self {
        self.detail = (!why.is_empty()).then_some(why);
        self
    }
}

/// The address this computer would use towards `ip`. Nothing is sent.
fn own_address(ip: IpAddr) -> Option<IpAddr> {
    let any: IpAddr = if ip.is_ipv4() {
        std::net::Ipv4Addr::UNSPECIFIED.into()
    } else {
        std::net::Ipv6Addr::UNSPECIFIED.into()
    };
    let s = std::net::UdpSocket::bind((any, 0)).ok()?;
    s.connect((ip, 9)).ok()?;
    s.local_addr().ok().map(|a| a.ip())
}

/// Addresses of a name, IPv4 first because every network has it.
async fn resolve(host: &str) -> Result<Vec<IpAddr>, Failure> {
    let look = tokio::net::lookup_host((host, 0));
    match tokio::time::timeout(NAME_TIMEOUT, look).await {
        Err(_) => Err((Code::DnsDown, String::new())),
        Ok(Err(e)) => {
            let why = e.to_string();
            // What the system says when no name server answered, as opposed to "no such name".
            let down = why.contains("Temporary failure") || why.contains("try again");
            Err((if down { Code::DnsDown } else { Code::NoName }, why))
        }
        Ok(Ok(found)) => {
            let mut ips: Vec<IpAddr> = vec![];
            for a in found {
                if !ips.contains(&a.ip()) {
                    ips.push(a.ip());
                }
            }
            ips.sort_by_key(|ip| ip.is_ipv6());
            ips.truncate(MAX_ADDRESSES);
            if ips.is_empty() {
                return Err((Code::NoName, String::new()));
            }
            Ok(ips)
        }
    }
}

async fn connect(addr: SocketAddr) -> Result<TcpStream, Failure> {
    let r = tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect(addr)).await;
    let code = match Answer::of(&r) {
        Answer::Refused => Code::Refused,
        Answer::Unreachable => Code::Unreachable,
        Answer::Open | Answer::Silent => Code::Silent,
    };
    match r {
        Ok(Ok(s)) => {
            let _ = s.set_nodelay(true);
            Ok(s)
        }
        Ok(Err(e)) => Err((code, e.to_string())),
        Err(_) => Err((code, String::new())),
    }
}

type TlsStream = tokio_rustls::client::TlsStream<TcpStream>;

/// Takes every certificate, which is judged separately.
async fn encrypt(host: &str, tcp: TcpStream, config: ClientConfig) -> Result<TlsStream, Failure> {
    let name =
        ServerName::try_from(host.to_string()).map_err(|e| (Code::TlsFailed, e.to_string()))?;
    let shake = TlsConnector::from(Arc::new(config)).connect(name, tcp);
    match tokio::time::timeout(TLS_TIMEOUT, shake).await {
        Ok(Ok(s)) => Ok(s),
        Ok(Err(e)) => {
            let inner = e.get_ref().and_then(|e| e.downcast_ref::<rustls::Error>());
            let code = match inner {
                Some(rustls::Error::InvalidMessage(_)) => Code::NotTls,
                _ => Code::TlsFailed,
            };
            Err((code, e.to_string()))
        }
        Err(_) => Err((Code::TlsFailed, "timed out".into())),
    }
}

fn certificate(valid: Option<(i64, i64)>, trust: Trust, now: i64) -> Code {
    match (valid, trust) {
        (Some((from, to)), _) if now < from || now > to => Code::CertDates,
        (_, Trust::WrongName) => Code::CertName,
        (_, Trust::Untrusted) => Code::CertUntrusted,
        (_, Trust::Unknown) => Code::CertUnknown,
        (Some((_, to)), Trust::Ok) if to - now < EXPIRES_SOON => Code::CertExpiring,
        (_, Trust::Ok) => Code::Ok,
    }
}

type Conn = SendRequest<Empty<Bytes>>;

async fn open_http<S>(stream: S) -> Result<Conn, Failure>
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let (sender, conn) = http1::handshake(TokioIo::new(stream))
        .await
        .map_err(|e| failure(&e))?;
    // Ends when `sender` and the body are gone.
    tokio::spawn(conn);
    Ok(sender)
}

fn failure(e: &hyper::Error) -> Failure {
    let code = if e.is_parse() {
        Code::NotHttp
    } else {
        Code::Cut
    };
    (code, e.to_string())
}

async fn within<T>(f: impl Future<Output = Result<T, hyper::Error>>) -> Result<T, Failure> {
    match tokio::time::timeout(REPLY_TIMEOUT, f).await {
        Ok(r) => r.map_err(|e| failure(&e)),
        Err(_) => Err((Code::NoReply, String::new())),
    }
}

async fn get(conn: &mut Conn, url: &Url) -> Result<Response<Incoming>, Failure> {
    let mut to = url.path().to_string();
    if let Some(q) = url.query() {
        to = format!("{to}?{q}");
    }
    let port = url.port().map(|p| format!(":{p}")).unwrap_or_default();
    let host = format!("{}{port}", url.host_str().unwrap_or_default());
    let req = Request::get(to)
        .header(HOST, host)
        .header(
            USER_AGENT,
            concat!("sgrinder-connection-check/", env!("CARGO_PKG_VERSION")),
        )
        .header("accept", "*/*")
        .body(Empty::new())
        .map_err(|e| (Code::Cut, e.to_string()))?;
    within(conn.send_request(req)).await
}

/// The body, and whether that is all of it.
async fn read(mut body: Incoming) -> Result<(Vec<u8>, bool), Failure> {
    let all = async {
        let mut out = vec![];
        while let Some(f) = body.frame().await {
            if let Some(d) = f?.data_ref() {
                out.extend_from_slice(d);
            }
            if out.len() >= BODY_LIMIT {
                return Ok((out, false));
            }
        }
        Ok((out, true))
    };
    within(all).await
}

fn answered(status: u16, url: &Url, body: &[u8]) -> Code {
    match status {
        400 if url.scheme() == "http" && {
            // What nginx, Apache and Go say on an HTTPS port.
            let text = String::from_utf8_lossy(&body[..body.len().min(2048)]);
            text.contains("HTTPS port")
                || text.contains("SSL-enabled server port")
                || text.contains("HTTPS server")
        } =>
        {
            Code::NeedsHttps
        }
        401 | 403 | 407 => Code::NeedsLogin,
        429 => Code::TooMany,
        400..=499 => Code::NoPage,
        502..=504 => Code::Gateway,
        500..=599 => Code::ServerError,
        _ => Code::Ok,
    }
}

fn beginning(body: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(&body[..body.len().min(400)]);
    // A character can be cut in half at the end.
    let text = match text {
        Ok(t) => t,
        Err(e) if e.error_len().is_none() => std::str::from_utf8(&body[..e.valid_up_to()]).ok()?,
        Err(_) => return None,
    };
    let words = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let out: String = words
        .chars()
        .filter(|c| !c.is_control())
        .take(120)
        .collect();
    (!out.is_empty()).then_some(out)
}

fn content(status: u16, kind: &str, body: &[u8], whole: bool, expect: Option<&str>) -> Code {
    if let Some(want) = expect {
        return match std::str::from_utf8(body) {
            Ok(t) if t.contains(want) => Code::TextFound,
            Ok(_) if whole => Code::TextMissing,
            // Other encodings share only the letters of English.
            _ if want.is_ascii() && String::from_utf8_lossy(body).contains(want) => Code::TextFound,
            _ if want.is_ascii() && whole => Code::TextMissing,
            _ => Code::TextUnknown,
        };
    }
    if body.iter().all(u8::is_ascii_whitespace) {
        return if matches!(status, 204 | 205) {
            Code::Look
        } else {
            Code::Empty
        };
    }
    if let Some(title) = html_title(body) {
        let t = title.to_lowercase();
        let has = |words: &[&str]| words.iter().any(|w| t.contains(w));
        if has(&[
            "welcome to nginx",
            "apache2 ubuntu default page",
            "apache2 debian default page",
            "iis windows server",
            "test page for the",
        ]) {
            return Code::DefaultPage;
        }
        if has(&[
            "error",
            "not found",
            "bad gateway",
            "unavailable",
            "maintenance",
            "오류",
            "에러",
            "점검",
            "エラー",
            "メンテナンス",
        ]) {
            return Code::ErrorPage;
        }
    } else if kind.contains("json") {
        let v: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
        let error = v
            .get("error")
            .is_some_and(|e| !e.is_null() && e != false && e != "" && e != 0);
        if error || v.get("success").is_some_and(|s| s == false) {
            return Code::ErrorPage;
        }
    }
    Code::Look
}

/// Connects again and again, a new connection each time.
async fn repeat(
    url: &Url,
    pin: Option<IpAddr>,
    n: u32,
    pause: Duration,
    from: &Vantage,
    relayed: bool,
    send: &impl Fn(Event),
) {
    let start = Instant::now();
    let mut clock = tokio::time::interval(pause);
    clock.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    // The walk has just ended.
    clock.tick().await;
    for i in 0..n {
        clock.tick().await;
        let mut t = Try {
            at_ms: start.elapsed().as_millis() as u64,
            ..Default::default()
        };
        let began = Instant::now();
        t.code = once(url, pin, i, from, relayed, &mut t).await.err();
        t.total_ms = ms(began);
        let busy = t.code == Some(Code::TooMany);
        send(Event::Try(t));
        // The server asks to be left alone.
        if busy {
            return;
        }
    }
}

async fn once(
    url: &Url,
    pin: Option<IpAddr>,
    i: u32,
    from: &Vantage,
    relayed: bool,
    out: &mut Try,
) -> Result<(), Code> {
    let host = host(url);
    let ip = match pin.or(host.parse().ok()) {
        Some(ip) => ip,
        None => {
            let t = Instant::now();
            let ips = resolve(&host).await;
            out.name_ms = Some(ms(t));
            let mut ips = ips.map_err(|e| e.0)?;
            // Takes turns, since other programs also end up at any of them.
            let v4 = ips[0].is_ipv4();
            ips.retain(|ip| ip.is_ipv4() == v4);
            ips.sort_unstable();
            ips[i as usize % ips.len()]
        }
    };
    if place(ip, from).is_none() {
        return Err(Code::Unreachable);
    }
    out.address = Some(ip);
    let port = url.port_or_known_default().unwrap_or(80);
    let t = Instant::now();
    let tcp = connect(SocketAddr::new(ip, port)).await;
    out.connect_ms = Some(ms(t));
    let tcp = tcp.map_err(|e| e.0)?;
    let watch = (!relayed).then(|| Watch::new(&tcp)).flatten();
    let res = exchange(url, &host, tcp, out).await;
    if let Some((resent, rtt)) = watch.and_then(|w| w.read()) {
        out.resent = Some(resent);
        out.rtt_ms = Some(rtt);
    }
    res
}

async fn exchange(url: &Url, host: &str, tcp: TcpStream, out: &mut Try) -> Result<(), Code> {
    let mut conn = if url.scheme() == "https" {
        // Made anew, so that no try gets a shortcut from an earlier one.
        let config = engine_tls::config(true).map_err(|_| Code::TlsFailed)?;
        let t = Instant::now();
        let s = encrypt(host, tcp, config).await;
        out.tls_ms = Some(ms(t));
        open_http(s.map_err(|e| e.0)?).await
    } else {
        open_http(tcp).await
    }
    .map_err(|e| e.0)?;
    let t = Instant::now();
    let r = get(&mut conn, url).await;
    out.reply_ms = Some(ms(t));
    let r = r.map_err(|e| e.0)?;
    let status = r.status().as_u16();
    out.status = Some(status);
    read(r.into_body()).await.map_err(|e| e.0)?;
    match answered(status, url, &[]) {
        c @ (Code::Gateway | Code::ServerError | Code::TooMany) => Err(c),
        _ => Ok(()),
    }
}

/// Reads what the system counted for one connection. Holds the socket open until then.
struct Watch(#[cfg(target_os = "linux")] std::os::fd::OwnedFd);

impl Watch {
    #[cfg(target_os = "linux")]
    fn new(s: &TcpStream) -> Option<Self> {
        use std::os::fd::AsFd;
        s.as_fd().try_clone_to_owned().ok().map(Self)
    }

    #[cfg(not(target_os = "linux"))]
    fn new(_: &TcpStream) -> Option<Self> {
        None
    }

    /// Packets this side had to send again (the first one included), and the round trip
    /// in ms.
    #[cfg(target_os = "linux")]
    fn read(&self) -> Option<(u32, f64)> {
        use std::os::fd::AsRawFd;
        // The first part of `struct tcp_info`, which never changes: 8 bytes, then numbers
        // of 4 bytes.
        const RTT: usize = 17;
        const TOTAL_RETRANS: usize = 25;
        let mut info = [0u32; TOTAL_RETRANS + 1];
        let mut len = std::mem::size_of_val(&info) as libc::socklen_t;
        // SAFETY: the pointer and length describe `info`, and the socket is open.
        let r = unsafe {
            libc::getsockopt(
                self.0.as_raw_fd(),
                libc::IPPROTO_TCP,
                libc::TCP_INFO,
                info.as_mut_ptr().cast(),
                &mut len,
            )
        };
        let full = r == 0 && len as usize == std::mem::size_of_val(&info);
        full.then(|| {
            let rtt = info[RTT] as f64 / 1000.0;
            (info[TOTAL_RETRANS], (rtt * 100.0).round() / 100.0)
        })
    }

    #[cfg(not(target_os = "linux"))]
    fn read(&self) -> Option<(u32, f64)> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::super::{State, View};
    use super::*;
    use std::sync::Mutex;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// A server that sends the next of `answers` on each connection, over and over, and
    /// closes it. An empty one closes without a word.
    async fn server(answers: &'static [&'static str]) -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            let mut n = 0;
            while let Ok((mut s, _)) = l.accept().await {
                let a = answers[n % answers.len()];
                n += 1;
                tokio::spawn(async move {
                    let mut b = [0u8; 2048];
                    let _ = s.read(&mut b).await;
                    let a = a.replace("PORT", &port.to_string());
                    let _ = s.write_all(a.as_bytes()).await;
                });
            }
        });
        port
    }

    struct Got {
        path: Path,
        tries: Vec<Try>,
    }

    impl Got {
        fn codes(&self) -> Vec<Code> {
            self.path.stages.iter().map(|s| s.code).collect()
        }
    }

    async fn check(url: String, ip: Option<&str>, expect: Option<&str>, tries: u32) -> Got {
        check_from(Vantage::default(), url, ip, expect, tries).await
    }

    async fn check_from(
        from: Vantage,
        url: String,
        ip: Option<&str>,
        expect: Option<&str>,
        tries: u32,
    ) -> Got {
        let got = Mutex::new((None, vec![], None));
        let req = CheckRequest {
            check_id: "c".into(),
            url,
            ip: ip.map(|s| s.parse().unwrap()),
            expect: expect.map(str::to_string),
            tries,
        };
        run(req, from, |e| {
            let mut g = got.lock().unwrap();
            match e {
                Event::Path(p) => g.0 = Some(*p),
                Event::Try(t) => g.1.push(t),
                Event::Done { error } => g.2 = Some(error),
            }
        })
        .await;
        let (path, tries, done) = got.into_inner().unwrap();
        assert_eq!(done, Some(None));
        let path = path.unwrap();
        assert_eq!(path.stages.len(), 5);
        Got { path, tries }
    }

    const PAGE: &str = "HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: 39\r\nconnection: close\r\n\r\n<title>Shop</title><p>Welcome back!</p>";

    #[tokio::test]
    async fn a_page_and_what_it_should_contain() {
        let port = server(&[PAGE]).await;
        let url = format!("http://shop.test:{port}/?key=secret");
        let g = check(url.clone(), Some("127.0.0.1"), None, 2).await;
        use Code::*;
        assert_eq!(g.codes(), [Pinned, Ok, Plain, Ok, Look]);
        assert_eq!(g.path.seen.title.as_deref(), Some("Shop"));
        assert_eq!(g.path.seen.keeps_open, Some(false));
        assert!(!serde_json::to_string(&g.path).unwrap().contains("secret"));
        assert_eq!(g.tries.len(), 2);
        assert!(g
            .tries
            .iter()
            .all(|t| t.code.is_none() && t.status == Some(200)));
        if cfg!(target_os = "linux") {
            let t = &g.tries[0];
            assert_eq!(t.resent, Some(0));
            assert!(
                t.rtt_ms.unwrap() > 0.0 && t.rtt_ms.unwrap() < 100.0,
                "{t:?}"
            );
        }
        for (want, code) in [("Welcome", TextFound), ("Goodbye", TextMissing)] {
            let g = check(url.clone(), Some("127.0.0.1"), Some(want), 0).await;
            assert_eq!(g.codes()[4], code);
        }
    }

    #[tokio::test]
    async fn localhost_in_a_container_is_the_computer_that_runs_it() {
        use Code::*;
        // Stands for the computer. Nothing listens on the "container's" own 127.0.0.2.
        let port = server(&[PAGE]).await;
        let from = |computer: &[&str]| Vantage {
            computer: computer.iter().map(|a| a.parse().unwrap()).collect(),
            docker_host: true,
            ..Default::default()
        };
        let url = format!("http://127.0.0.2:{port}");
        let g = check_from(from(&["127.0.0.1"]), url.clone(), None, None, 2).await;
        assert_eq!(g.codes(), [Literal, Ok, Plain, Ok, Look]);
        assert_eq!(g.path.notes, [Note::DockerHost]);
        let computer = Some("127.0.0.1".parse().unwrap());
        assert!(g
            .tries
            .iter()
            .all(|t| t.code.is_none() && t.address == computer));

        // It can't be reached, or an IP was asked for.
        let g = check_from(from(&[]), url.clone(), None, None, 0).await;
        assert_eq!(g.path.notes, [Note::LocalhostInDocker]);
        let g = check_from(from(&["127.0.0.1"]), url, Some("127.0.0.2"), None, 0).await;
        assert_eq!(g.path.notes, [Note::LocalhostInDocker]);
        assert_eq!(g.codes()[0], Pinned);
    }

    #[tokio::test]
    async fn keeps_to_the_localhost_address_that_answers() {
        // As development servers do.
        let Ok(l) = TcpListener::bind("[::1]:0").await else {
            return; // No IPv6 here
        };
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = l.accept().await {
                let _ = s.read(&mut [0; 1024]).await;
                let _ = s.write_all(PAGE.as_bytes()).await;
            }
        });
        let both = resolve("localhost").await.unwrap();
        if !both.iter().any(IpAddr::is_ipv6) {
            return; // The system knows only one
        }
        let g = check(format!("http://localhost:{port}"), None, None, 2).await;
        use Code::*;
        assert_eq!(g.codes(), [Ok, Ok, Plain, Ok, Look]);
        assert!(g.tries.iter().all(|t| t.code.is_none()), "{:?}", g.tries);
    }

    #[tokio::test]
    async fn stops_at_the_step_that_fails() {
        use Code::*;
        // A port that was free a moment ago.
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        drop(l);
        let g = check(format!("http://127.0.0.1:{port}"), None, None, 20).await;
        assert_eq!(
            g.codes(),
            [Literal, Refused, NotReached, NotReached, NotReached]
        );
        assert_eq!(g.tries.len(), TRIES_WHEN_DOWN as usize);
        assert!(g.tries.iter().all(|t| t.code == Some(Refused)));

        let g = check("http://no-such-name.invalid".into(), None, None, 0).await;
        assert!(matches!(g.codes()[0], NoName | DnsDown), "{:?}", g.codes());
        assert_eq!(g.path.stages[1].state, State::NotReached);

        let cut = server(&[""]).await;
        let g = check(format!("http://127.0.0.1:{cut}"), None, None, 0).await;
        assert_eq!(g.codes()[3], Cut);
        let short = server(&["HTTP/1.1 200 OK\r\ncontent-length: 50\r\n\r\nhalf"]).await;
        let g = check(format!("http://127.0.0.1:{short}"), None, None, 0).await;
        assert_eq!(g.codes()[3], Cut);
        let ssh = server(&["SSH-2.0-OpenSSH_9.6\r\n"]).await;
        let g = check(format!("http://127.0.0.1:{ssh}"), None, None, 0).await;
        assert_eq!(g.codes()[3], NotHttp);
        // Plain HTTP where HTTPS was asked for.
        let plain = server(&[PAGE]).await;
        let g = check(format!("https://127.0.0.1:{plain}"), None, None, 0).await;
        assert_eq!(g.codes()[2], NotTls);
    }

    #[tokio::test]
    async fn follows_redirects_and_notices_circles() {
        use Code::*;
        const AWAY: &str = "HTTP/1.1 302 Found\r\nlocation: http://127.0.0.1:PORT/in?token=1\r\ncontent-length: 0\r\nconnection: close\r\n\r\n";
        let port = server(&[AWAY, PAGE]).await;
        let g = check(format!("http://127.0.0.1:{port}"), None, None, 0).await;
        assert_eq!(g.codes(), [Literal, Ok, Plain, Ok, Look]);
        assert_eq!(g.path.hops.len(), 1);
        assert_eq!(g.path.hops[0].to, format!("http://127.0.0.1:{port}/in"));
        assert_eq!(g.path.url, g.path.hops[0].to);

        let port = server(&[AWAY]).await;
        let g = check(format!("http://127.0.0.1:{port}"), None, None, 0).await;
        assert_eq!(g.codes(), [Literal, Ok, Plain, Loop, NotReached]);
    }

    #[tokio::test]
    async fn a_server_that_drops_every_second_connection_is_flaky() {
        // The walk uses one connection, so the tries see the pattern from its second.
        let port = server(&[PAGE, ""]).await;
        let g = check(format!("http://127.0.0.1:{port}"), None, None, 6).await;
        let failed = g.tries.iter().filter(|t| t.code == Some(Code::Cut)).count();
        assert_eq!((g.tries.len(), failed), (6, 3));
        let mut v = View {
            agent_id: "a".into(),
            agent: "a".into(),
            running: true,
            error: None,
            path: Some(g.path),
            tries: g.tries,
            verdict: None,
            steady: None,
        };
        v.end(None);
        assert_eq!(v.verdict, Some(super::super::Verdict::Flaky));
    }

    #[test]
    fn certificates() {
        let day = 86_400;
        let c = |to: i64, trust| certificate(Some((0, 100 * day)), trust, to);
        assert_eq!(c(day, Trust::Ok), Code::Ok);
        assert_eq!(c(90 * day, Trust::Ok), Code::CertExpiring);
        assert_eq!(c(101 * day, Trust::Untrusted), Code::CertDates);
        assert_eq!(c(day, Trust::WrongName), Code::CertName);
        assert_eq!(c(day, Trust::Untrusted), Code::CertUntrusted);
        assert_eq!(c(day, Trust::Unknown), Code::CertUnknown);
    }

    #[test]
    fn answers_and_contents() {
        let u = Url::parse("http://a.test").unwrap();
        let nginx = b"<title>400 The plain HTTP request was sent to HTTPS port</title>";
        assert_eq!(answered(400, &u, nginx), Code::NeedsHttps);
        assert_eq!(answered(400, &u, b"bad"), Code::NoPage);
        assert_eq!(answered(502, &u, b""), Code::Gateway);
        assert_eq!(answered(500, &u, b""), Code::ServerError);
        assert_eq!(answered(403, &u, b""), Code::NeedsLogin);
        assert_eq!(answered(204, &u, b""), Code::Ok);

        let html = |b: &str| content(200, "text/html", b.as_bytes(), true, None);
        assert_eq!(html(" \n"), Code::Empty);
        assert_eq!(html("<title>Welcome to nginx!</title>"), Code::DefaultPage);
        assert_eq!(html("<title>서비스 점검 중</title>"), Code::ErrorPage);
        assert_eq!(html("<title>Shop</title>"), Code::Look);
        let json = |b: &str| content(200, "application/json", b.as_bytes(), true, None);
        assert_eq!(json(r#"{"error":"no db"}"#), Code::ErrorPage);
        assert_eq!(json(r#"{"error":null,"items":[]}"#), Code::Look);
        // Korean text in an old encoding can't be compared.
        let old = b"\xc8\xaf\xbf\xb5";
        assert_eq!(
            content(200, "text/html", old, true, Some("환영")),
            Code::TextUnknown
        );
        assert_eq!(beginning("가나다".as_bytes()).as_deref(), Some("가나다"));
    }
}
