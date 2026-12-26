//! Agent side of nearby-server discovery.
//!
//! Gentle by design: TCP connection attempts are paced (default 50 per second) and go
//! around all addresses before trying the next port, so one computer sees them seconds
//! apart. Every open web port gets at most 17 small HTTP GETs, one after another with a
//! pause in between, and one computer is never read by two workers at once. Ports of
//! databases and the like are only checked for being open: nothing is sent to them.
//! Nothing but GET is ever sent, and only to private addresses (the range is checked
//! again here, whatever the controller asked for) or to the agent's own computer. Which
//! devices exist and what looks blocked is read from the same attempts ([`presence`]).

use super::flaws::{self, Software};
use super::net::{check_scan_range, Vantage};
use super::presence::{self, Answer, Answers};
use super::{AgentEvent, ApiDoc, Endpoint, PathProbe, ScanRequest, Service};
use sgrinder_engine::runner::CancelToken as CancellationToken;
use std::collections::{BTreeMap, BTreeSet};
use std::net::{IpAddr, Ipv4Addr};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::net::TcpStream;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

/// Common web ports, then a few that shouldn't be open to a whole network.
pub const DEFAULT_PORTS: [u16; 16] = [
    80, 443, 3000, 5000, 8000, 8080, 8081, 8443, 9000, 23, 2375, 3306, 5432, 6379, 9200, 27017,
];
/// Ports that don't speak HTTP, or where a request could do more than read a page. Only
/// the TCP connection is made. The name is what usually listens there.
const CONNECT_ONLY: [(u16, &str); 8] = [
    (23, "Telnet"),
    (2375, "Docker"),
    (1433, "SQL Server"),
    (3306, "MySQL"),
    (5432, "PostgreSQL"),
    (6379, "Redis"),
    (11211, "Memcached"),
    (27017, "MongoDB"),
];
/// Pause between two requests to the same computer: at most 10 a second.
const GET_PAUSE: Duration = Duration::from_millis(100);
pub const DEFAULT_RATE: u32 = 50;
pub const MAX_RATE: u32 = 200;
pub const MAX_PORTS: usize = 16;
/// Windows asks a port that refused two more times and only says so after about 2 s.
const CONNECT_TIMEOUT: Duration = Duration::from_millis(if cfg!(windows) { 2500 } else { 800 });
const CONNECT_PARALLEL: usize = if cfg!(windows) { 160 } else { 64 };
const HTTP_WORKERS: usize = 4;
pub(crate) const BODY_LIMIT: usize = 256 << 10;
const DOC_LIMIT: usize = 8 << 20;
const MAX_ENDPOINTS: usize = 300;

pub const HEALTH_PATHS: [&str; 6] = [
    "/health",
    "/healthz",
    "/actuator/health",
    "/api/health",
    "/ping",
    "/status",
];
pub const OPENAPI_PATHS: [&str; 8] = [
    "/openapi.json",
    "/v3/api-docs",
    "/swagger.json",
    "/v2/api-docs",
    "/api-docs",
    "/swagger/v1/swagger.json",
    "/api/openapi.json",
    "/docs/openapi.json",
];

/// What usually listens on a port that is only checked for being open.
pub fn connect_only(port: u16) -> Option<&'static str> {
    CONNECT_ONLY
        .iter()
        .find(|(p, _)| *p == port)
        .map(|(_, n)| *n)
}

/// Checks ports and rate the same way on both sides.
pub fn check_ports(ports: &[u16]) -> Result<Vec<u16>, String> {
    let mut out: Vec<u16> = ports.iter().copied().filter(|p| *p != 0).collect();
    out.sort_unstable();
    out.dedup();
    if out.is_empty() {
        return Err("There are no ports to scan".into());
    }
    if out.len() > MAX_PORTS {
        return Err(format!("You can choose up to {MAX_PORTS} ports"));
    }
    Ok(out)
}

/// Runs one scan and reports through `send`. Always ends with a `Done` event.
pub async fn run(
    req: ScanRequest,
    from: Vantage,
    cancel: CancellationToken,
    send: Arc<dyn Fn(AgentEvent) + Send + Sync>,
) {
    let scan_id = req.scan_id.clone();
    let res = scan(req, from, cancel.clone(), send.clone()).await;
    send(AgentEvent::Done {
        scan_id,
        error: res.err(),
        cancelled: cancel.is_cancelled(),
    });
}

struct Counters {
    phase: Mutex<&'static str>,
    done: AtomicU64,
    total: AtomicU64,
    open: AtomicU64,
}

async fn scan(
    req: ScanRequest,
    from: Vantage,
    cancel: CancellationToken,
    send: Arc<dyn Fn(AgentEvent) + Send + Sync>,
) -> Result<(), String> {
    let mut hosts: Vec<Ipv4Addr> = if req.this_computer {
        from.computer.clone()
    } else {
        vec![]
    };
    if !req.cidr.is_empty() {
        for ip in check_scan_range(&req.cidr)?.hosts() {
            if !hosts.contains(&ip) {
                hosts.push(ip);
            }
        }
    }
    if hosts.is_empty() {
        return Err("There is nothing to scan".into());
    }
    let ports = check_ports(&req.ports)?;
    let rate = req.rate.clamp(1, MAX_RATE);
    let targets: Vec<(Ipv4Addr, u16)> = ports
        .iter()
        .flat_map(|p| hosts.iter().map(move |h| (*h, *p)))
        .collect();

    let c = Arc::new(Counters {
        phase: Mutex::new("connect"),
        done: AtomicU64::new(0),
        total: AtomicU64::new(targets.len() as u64),
        open: AtomicU64::new(0),
    });
    // Progress once a second, also while the HTTP phase is slow.
    let reporter = {
        let (c, send, id, cancel) = (c.clone(), send.clone(), req.scan_id.clone(), cancel.clone());
        tokio::spawn(async move {
            let mut t = tokio::time::interval(Duration::from_secs(1));
            loop {
                tokio::select! {
                    _ = t.tick() => {}
                    _ = cancel.cancelled() => {}
                }
                let phase = *c.phase.lock().unwrap_or_else(|p| p.into_inner());
                send(AgentEvent::Progress {
                    scan_id: id.clone(),
                    phase: phase.to_string(),
                    done: c.done.load(Ordering::Relaxed),
                    total: c.total.load(Ordering::Relaxed),
                    open: c.open.load(Ordering::Relaxed),
                });
                if cancel.is_cancelled() {
                    break;
                }
            }
        })
    };

    // 1. Paced TCP connects.
    let started = Instant::now();
    let mut answers = Answers::new();
    let mut note = |(ip, port, answer): (Ipv4Addr, u16, Answer)| {
        answers.entry(ip).or_default().insert(port, answer);
    };
    let mut tick = tokio::time::interval(Duration::from_secs_f64(1.0 / rate as f64));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let sem = Arc::new(Semaphore::new(CONNECT_PARALLEL));
    let mut set = JoinSet::new();
    for (ip, port) in targets {
        tokio::select! {
            _ = cancel.cancelled() => break,
            _ = tick.tick() => {}
        }
        let Ok(permit) = sem.clone().acquire_owned().await else {
            break;
        };
        let c = c.clone();
        set.spawn(async move {
            let r = tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect((ip, port))).await;
            let answer = Answer::of(&r);
            c.done.fetch_add(1, Ordering::Relaxed);
            if answer == Answer::Open {
                c.open.fetch_add(1, Ordering::Relaxed);
            }
            drop(permit);
            (ip, port, answer)
        });
        while let Some(r) = set.try_join_next() {
            r.into_iter().for_each(&mut note);
        }
    }
    while let Some(r) = set.join_next().await {
        r.into_iter().for_each(&mut note);
    }
    // Devices that are there although no door was open. Nothing more is sent for this.
    let on_link = presence::on_link(&hosts, &from);
    let mut neighbors = BTreeSet::new();
    if !on_link.is_empty() {
        tokio::select! {
            _ = cancel.cancelled() => {}
            _ = tokio::time::sleep(presence::SETTLE.saturating_sub(started.elapsed())) => {
                neighbors = presence::neighbors(&on_link).await;
            }
        }
    }
    if cancel.is_cancelled() {
        reporter.abort();
        return Ok(());
    }

    if !req.cidr.is_empty() {
        send(AgentEvent::Presence {
            scan_id: req.scan_id.clone(),
            presence: presence::look(&hosts, &answers, &neighbors, &from),
        });
    }

    // 2. A few GETs per open port, computer by computer.
    let mut open: Vec<(Ipv4Addr, u16)> = answers
        .iter()
        .flat_map(|(ip, ports)| ports.iter().map(move |(p, a)| (*ip, *p, *a)))
        .filter(|(_, _, a)| *a == Answer::Open)
        .map(|(ip, port, _)| (ip, port))
        .collect();
    open.sort();
    // A server listening on all addresses answers on 127.0.0.1 too: read it once, under
    // the address others can use.
    let on_network: Vec<u16> = open
        .iter()
        .filter(|(ip, _)| !ip.is_loopback() && from.computer.contains(ip))
        .map(|(_, port)| *port)
        .collect();
    open.retain(|(ip, port)| !(ip.is_loopback() && on_network.contains(port)));
    *c.phase.lock().unwrap_or_else(|p| p.into_inner()) = "http";
    c.done.store(0, Ordering::Relaxed);
    c.total.store(open.len() as u64, Ordering::Relaxed);
    let client = client().map_err(|e| format!("Couldn't create the HTTP client: {e}"))?;
    let sem = Arc::new(Semaphore::new(HTTP_WORKERS));
    let mut set = JoinSet::new();
    let mut by_host: BTreeMap<Ipv4Addr, Vec<u16>> = BTreeMap::new();
    for (ip, port) in open {
        by_host.entry(ip).or_default().push(port);
    }
    for (ip, ports) in by_host {
        let Ok(permit) = sem.clone().acquire_owned().await else {
            break;
        };
        if cancel.is_cancelled() {
            break;
        }
        let (client, c, send, id, cancel) = (
            client.clone(),
            c.clone(),
            send.clone(),
            req.scan_id.clone(),
            cancel.clone(),
        );
        let this_computer = from.computer.contains(&ip);
        let is_self = ip.is_loopback() || from.own.contains(&ip);
        let reach = from.reach(ip);
        set.spawn(async move {
            let _permit = permit;
            for port in ports {
                let svc = tokio::select! {
                    s = probe(&client, ip, port) => s,
                    _ = cancel.cancelled() => return,
                };
                c.done.fetch_add(1, Ordering::Relaxed);
                send(AgentEvent::Found {
                    scan_id: id.clone(),
                    service: Box::new(Service {
                        is_self,
                        this_computer,
                        reach,
                        ..svc
                    }),
                });
            }
        });
    }
    while set.join_next().await.is_some() {}
    reporter.abort();
    Ok(())
}

fn client() -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .connect_timeout(Duration::from_secs(2))
        .redirect(reqwest::redirect::Policy::none())
        .tls_danger_accept_invalid_certs(true)
        .no_proxy()
        .user_agent(concat!("sgrinder-discovery/", env!("CARGO_PKG_VERSION")))
        .build()
}

pub(crate) struct Resp {
    pub status: u16,
    pub server: Option<String>,
    pub content_type: Option<String>,
    pub software: Vec<Software>,
    pub headers: reqwest::header::HeaderMap,
    pub body: Vec<u8>,
    pub latency_ms: f64,
}

pub(crate) async fn get(client: &reqwest::Client, url: &str, limit: usize) -> Result<Resp, String> {
    tokio::time::sleep(GET_PAUSE).await;
    let t = Instant::now();
    let mut r = client.get(url).send().await.map_err(|e| short_err(&e))?;
    let latency_ms = t.elapsed().as_secs_f64() * 1000.0;
    let h = |n: &str| {
        r.headers()
            .get(n)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.chars().take(120).collect::<String>())
    };
    let (server, content_type) = (h("server"), h("content-type"));
    let mut software = vec![];
    for text in [&server, &h("x-powered-by")].into_iter().flatten() {
        flaws::merge(&mut software, flaws::from_header(text));
    }
    let status = r.status().as_u16();
    let headers = r.headers().clone();
    let mut body = vec![];
    while let Ok(Some(chunk)) = r.chunk().await {
        body.extend_from_slice(&chunk);
        if body.len() >= limit {
            body.truncate(limit);
            break;
        }
    }
    flaws::merge(&mut software, flaws::from_page(&body));
    Ok(Resp {
        status,
        server,
        content_type,
        software,
        headers,
        body,
        latency_ms,
    })
}

fn short_err(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        "timed out".into()
    } else if e.is_connect() {
        "connection failed".into()
    } else {
        "not an HTTP response".into()
    }
}

pub(crate) fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

async fn probe(client: &reqwest::Client, ip: Ipv4Addr, port: u16) -> Service {
    let schemes = if matches!(port, 443 | 8443) {
        ["https", "http"]
    } else {
        ["http", "https"]
    };
    let mut svc = Service::new(IpAddr::V4(ip).to_string(), port);
    if connect_only(port).is_some() {
        return svc;
    }
    let mut last_err = String::new();
    for scheme in schemes {
        let base = format!("{scheme}://{ip}:{port}");
        match get(client, &format!("{base}/"), BODY_LIMIT).await {
            Ok(r) => {
                svc.scheme = scheme.into();
                svc.base_url = base;
                svc.status = Some(r.status);
                svc.title = html_title(&r.body);
                svc.server = r.server;
                svc.software = r.software;
                svc.content_type = r.content_type;
                svc.latency_ms = Some(round1(r.latency_ms));
                break;
            }
            Err(e) => last_err = e,
        }
    }
    if svc.base_url.is_empty() {
        svc.error = Some(format!(
            "The port is open but doesn't answer HTTP ({last_err})"
        ));
        return svc;
    }
    look_inside(client, &mut svc).await;
    svc
}

/// Reads the health check, management list and API document of a server whose home page
/// answered: at most 15 small GETs, one after another.
pub(crate) async fn look_inside(client: &reqwest::Client, svc: &mut Service) {
    for path in HEALTH_PATHS {
        if let Ok(r) = get(client, &format!("{}{path}", svc.base_url), 4096).await {
            // An error page often names the program behind a proxy.
            flaws::merge(&mut svc.software, r.software);
            if (200..300).contains(&r.status) {
                svc.health.push(PathProbe {
                    path: path.to_string(),
                    status: r.status,
                    latency_ms: round1(r.latency_ms),
                });
            }
        }
    }
    // Spring Boot lists its open management pages here. Only the list is read.
    if svc.health.iter().any(|h| h.path == "/actuator/health") {
        if let Ok(r) = get(client, &format!("{}/actuator", svc.base_url), BODY_LIMIT).await {
            if r.status == 200 {
                svc.actuator = actuator_links(&r.body);
            }
        }
    }
    for path in OPENAPI_PATHS {
        if let Ok(r) = get(client, &format!("{}{path}", svc.base_url), DOC_LIMIT).await {
            if r.status == 200 {
                if let Some(doc) = parse_openapi(&r.body, path) {
                    svc.openapi = Some(doc);
                    break;
                }
            }
        }
    }
}

/// Names in Spring Boot's `/actuator` index, such as `env` or `heapdump`.
fn actuator_links(body: &[u8]) -> Vec<String> {
    let v: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
    v["_links"]
        .as_object()
        .into_iter()
        .flat_map(|l| l.keys())
        .filter(|k| *k != "self" && k.len() <= 40)
        .take(40)
        .cloned()
        .collect()
}

pub fn html_title(body: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(&body[..body.len().min(64 << 10)]);
    let lower = text.to_ascii_lowercase();
    let start = lower.find("<title")?;
    let open_end = lower[start..].find('>')? + start + 1;
    let end = lower[open_end..].find("</title")? + open_end;
    let t: String = text[open_end..end]
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(120)
        .collect();
    (!t.is_empty()).then_some(t)
}

/// Reads the endpoints of an OpenAPI 3 or Swagger 2 JSON document.
pub fn parse_openapi(body: &[u8], source: &str) -> Option<ApiDoc> {
    let v: serde_json::Value = serde_json::from_slice(body).ok()?;
    let spec = v
        .get("openapi")
        .or_else(|| v.get("swagger"))?
        .as_str()?
        .to_string();
    let paths = v.get("paths")?.as_object()?;
    // Prefix for the paths: Swagger 2 basePath, or the path of OpenAPI 3's first server.
    let prefix = v
        .get("basePath")
        .and_then(|b| b.as_str())
        .map(str::to_string)
        .or_else(|| {
            let url = v.get("servers")?.get(0)?.get("url")?.as_str()?;
            Some(match url.find("://") {
                Some(i) => url[i + 3..]
                    .find('/')
                    .map(|j| url[i + 3 + j..].to_string())?,
                None => url.to_string(),
            })
        })
        .unwrap_or_default();
    let prefix = prefix.trim_end_matches('/').to_string();
    let prefix = if prefix.starts_with('/') || prefix.is_empty() {
        prefix
    } else {
        String::new()
    };
    let mut endpoints = vec![];
    let mut total = 0usize;
    for (path, item) in paths {
        let common = item.get("parameters");
        for m in ["get", "post", "put", "patch", "delete", "head"] {
            let Some(op) = item.get(m) else { continue };
            total += 1;
            if endpoints.len() >= MAX_ENDPOINTS {
                continue;
            }
            let required_query = [op.get("parameters"), common]
                .into_iter()
                .flatten()
                .filter_map(|p| p.as_array())
                .flatten()
                .any(|p| p["required"] == true && p["in"] != "path");
            let body_required = op.get("requestBody").is_some_and(|b| b["required"] == true)
                || (m != "get" && m != "head" && m != "delete");
            let summary = op
                .get("summary")
                .or_else(|| op.get("operationId"))
                .and_then(|s| s.as_str())
                .map(|s| s.chars().take(120).collect());
            endpoints.push(Endpoint {
                method: m.to_ascii_uppercase(),
                path: format!("{prefix}{path}"),
                summary,
                needs_input: path.contains('{') || required_query || body_required,
            });
        }
    }
    let info = v.get("info");
    let s = |k: &str| {
        info.and_then(|i| i.get(k))
            .and_then(|t| t.as_str())
            .map(|t| t.chars().take(120).collect())
    };
    Some(ApiDoc {
        source: source.to_string(),
        spec,
        title: s("title"),
        version: s("version"),
        total_endpoints: total,
        endpoints,
    })
}

#[cfg(test)]
mod tests {
    use super::super::Reach;
    use super::*;

    #[test]
    fn reads_titles() {
        assert_eq!(
            html_title(b"<html><head><TITLE>\n  Biblo  LAS </TITLE>").as_deref(),
            Some("Biblo LAS")
        );
        assert_eq!(html_title(b"{}"), None);
    }

    #[test]
    fn reads_openapi3_with_server_prefix() {
        let doc = br#"{
          "openapi": "3.0.1", "info": {"title": "LAS API", "version": "1.2"},
          "servers": [{"url": "http://10.0.1.7:8080/api"}],
          "paths": {
            "/books": {"get": {"summary": "list books"}, "post": {"requestBody": {"required": true}}},
            "/books/{id}": {"get": {"operationId": "getBook"}},
            "/search": {"get": {"parameters": [{"name": "q", "in": "query", "required": true}]}}
          }
        }"#;
        let d = parse_openapi(doc, "/v3/api-docs").unwrap();
        assert_eq!(d.title.as_deref(), Some("LAS API"));
        assert_eq!(d.total_endpoints, 4);
        let free: Vec<_> = d
            .endpoints
            .iter()
            .filter(|e| !e.needs_input)
            .map(|e| format!("{} {}", e.method, e.path))
            .collect();
        assert_eq!(free, ["GET /api/books"]);
    }

    #[test]
    fn reads_swagger2_base_path_and_ignores_other_json() {
        let doc = br#"{"swagger": "2.0", "basePath": "/v1/", "paths": {"/ping": {"get": {}}}}"#;
        let d = parse_openapi(doc, "/swagger.json").unwrap();
        assert_eq!(d.endpoints[0].path, "/v1/ping");
        assert!(parse_openapi(br#"{"status":"UP"}"#, "/x").is_none());
    }

    #[tokio::test]
    async fn scans_a_local_api_server() {
        use axum::routing::get;
        let app = axum::Router::new()
            .route(
                "/",
                get(|| async { "<html><title>Demo API</title></html>" }),
            )
            .route("/actuator/health", get(|| async { r#"{"status":"UP"}"# }))
            .route(
                "/v3/api-docs",
                get(|| async {
                    r#"{"openapi":"3.0.0","info":{"title":"Demo"},"paths":{"/items":{"get":{}}}}"#
                }),
            );
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        let closed = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };

        let events = Arc::new(Mutex::new(vec![]));
        let ev = events.clone();
        run(
            ScanRequest {
                scan_id: "s1".into(),
                cidr: "127.0.0.1/32".into(),
                ports: vec![port, closed],
                rate: 100,
                this_computer: false,
            },
            Vantage::default(),
            CancellationToken::new(),
            Arc::new(move |e| ev.lock().unwrap().push(e)),
        )
        .await;
        let events = events.lock().unwrap();
        let found: Vec<&Service> = events
            .iter()
            .filter_map(|e| match e {
                AgentEvent::Found { service, .. } => Some(&**service),
                _ => None,
            })
            .collect();
        assert_eq!(found.len(), 1, "{events:?}");
        let s = found[0];
        assert_eq!(s.port, port);
        assert_eq!(s.title.as_deref(), Some("Demo API"));
        assert_eq!(s.health.len(), 1);
        assert_eq!(s.openapi.as_ref().unwrap().endpoints[0].path, "/items");
        assert!(matches!(
            events.last(),
            Some(AgentEvent::Done {
                error: None,
                cancelled: false,
                ..
            })
        ));
    }

    /// "This computer" reads a server that only listens on loopback, says that others
    /// can't reach it, and sends nothing to a database port.
    #[tokio::test]
    async fn scans_this_computer_without_a_range() {
        let app = axum::Router::new()
            .route("/actuator/health", axum::routing::get(|| async { "UP" }))
            .route(
                "/actuator",
                axum::routing::get(|| async { r#"{"_links":{"self":{},"health":{},"env":{}}}"# }),
            );
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });

        let found = Arc::new(Mutex::new(vec![]));
        let f = found.clone();
        let req = |this_computer| ScanRequest {
            scan_id: "s".into(),
            cidr: String::new(),
            ports: vec![port],
            rate: 100,
            this_computer,
        };
        let send = Arc::new(move |e| {
            if let AgentEvent::Found { service, .. } = e {
                f.lock().unwrap().push(*service)
            }
        });
        let from = Vantage::new(vec![], None);
        scan(
            req(true),
            from.clone(),
            CancellationToken::new(),
            send.clone(),
        )
        .await
        .unwrap();
        let s = found.lock().unwrap().pop().unwrap();
        assert!(s.this_computer);
        assert_eq!(s.reach, Reach::LocalOnly);
        assert_eq!(s.actuator, ["env", "health"]);
        assert!(scan(req(false), from, CancellationToken::new(), send)
            .await
            .is_err());
    }

    #[tokio::test]
    async fn sends_nothing_to_database_ports() {
        // Nothing listens on this address, so a request would end in an error.
        let c = client().unwrap();
        let s = probe(&c, Ipv4Addr::new(127, 0, 0, 1), 6379).await;
        assert!(s.error.is_none() && s.base_url.is_empty());
    }

    #[test]
    fn port_lists_are_bounded() {
        assert_eq!(check_ports(&[8080, 80, 80]).unwrap(), [80, 8080]);
        assert!(check_ports(&DEFAULT_PORTS).is_ok());
        assert!(check_ports(&[]).is_err());
        assert!(check_ports(&(1..=20).collect::<Vec<_>>()).is_err());
    }
}
