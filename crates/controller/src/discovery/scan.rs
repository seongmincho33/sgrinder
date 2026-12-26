//! Agent side of nearby-server discovery.
//!
//! Gentle by design: TCP connection attempts are paced (default 50 per second), every
//! open port gets at most ~15 small HTTP GETs, one service at a time per worker and
//! four workers in total. Nothing but GET is ever sent, and only to private addresses
//! (the range is checked again here, whatever the controller asked for).

use super::net::check_scan_range;
use super::{AgentEvent, ApiDoc, Endpoint, PathProbe, ScanRequest, Service};
use sgrinder_engine::runner::CancelToken as CancellationToken;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::net::TcpStream;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

pub const DEFAULT_PORTS: [u16; 9] = [80, 443, 3000, 5000, 8000, 8080, 8081, 8443, 9000];
pub const DEFAULT_RATE: u32 = 50;
pub const MAX_RATE: u32 = 200;
pub const MAX_PORTS: usize = 16;
const CONNECT_TIMEOUT: Duration = Duration::from_millis(800);
const CONNECT_PARALLEL: usize = 64;
const HTTP_WORKERS: usize = 4;
const BODY_LIMIT: usize = 256 << 10;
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
    own: Vec<Ipv4Addr>,
    cancel: CancellationToken,
    send: Arc<dyn Fn(AgentEvent) + Send + Sync>,
) {
    let scan_id = req.scan_id.clone();
    let res = scan(req, own, cancel.clone(), send.clone()).await;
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
    own: Vec<Ipv4Addr>,
    cancel: CancellationToken,
    send: Arc<dyn Fn(AgentEvent) + Send + Sync>,
) -> Result<(), String> {
    let cidr = check_scan_range(&req.cidr)?;
    let ports = check_ports(&req.ports)?;
    let rate = req.rate.clamp(1, MAX_RATE);
    let targets: Vec<(Ipv4Addr, u16)> = cidr
        .hosts()
        .flat_map(|h| ports.iter().map(move |p| (h, *p)))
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
    let mut open: Vec<(Ipv4Addr, u16)> = vec![];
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
            let ok = matches!(
                tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect((ip, port))).await,
                Ok(Ok(_))
            );
            c.done.fetch_add(1, Ordering::Relaxed);
            if ok {
                c.open.fetch_add(1, Ordering::Relaxed);
            }
            drop(permit);
            ok.then_some((ip, port))
        });
        while let Some(r) = set.try_join_next() {
            open.extend(r.ok().flatten());
        }
    }
    while let Some(r) = set.join_next().await {
        open.extend(r.ok().flatten());
    }
    if cancel.is_cancelled() {
        reporter.abort();
        return Ok(());
    }

    // 2. A few GETs per open port.
    open.sort();
    *c.phase.lock().unwrap_or_else(|p| p.into_inner()) = "http";
    c.done.store(0, Ordering::Relaxed);
    c.total.store(open.len() as u64, Ordering::Relaxed);
    let client = client().map_err(|e| format!("Couldn't create the HTTP client: {e}"))?;
    let sem = Arc::new(Semaphore::new(HTTP_WORKERS));
    let mut set = JoinSet::new();
    for (ip, port) in open {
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
        let is_self = own.contains(&ip);
        set.spawn(async move {
            let svc = tokio::select! {
                s = probe(&client, ip, port) => s,
                _ = cancel.cancelled() => return,
            };
            c.done.fetch_add(1, Ordering::Relaxed);
            drop(permit);
            send(AgentEvent::Found {
                scan_id: id,
                service: Box::new(Service { is_self, ..svc }),
            });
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

struct Resp {
    status: u16,
    server: Option<String>,
    content_type: Option<String>,
    body: Vec<u8>,
    latency_ms: f64,
}

async fn get(client: &reqwest::Client, url: &str, limit: usize) -> Result<Resp, String> {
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
    let status = r.status().as_u16();
    let mut body = vec![];
    while let Ok(Some(chunk)) = r.chunk().await {
        body.extend_from_slice(&chunk);
        if body.len() >= limit {
            body.truncate(limit);
            break;
        }
    }
    Ok(Resp {
        status,
        server,
        content_type,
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

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

async fn probe(client: &reqwest::Client, ip: Ipv4Addr, port: u16) -> Service {
    let schemes = if matches!(port, 443 | 8443) {
        ["https", "http"]
    } else {
        ["http", "https"]
    };
    let mut svc = Service {
        host: IpAddr::V4(ip).to_string(),
        port,
        scheme: String::new(),
        base_url: String::new(),
        status: None,
        server: None,
        title: None,
        content_type: None,
        latency_ms: None,
        health: vec![],
        openapi: None,
        error: None,
        is_self: false,
    };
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
    for path in HEALTH_PATHS {
        if let Ok(r) = get(client, &format!("{}{path}", svc.base_url), 4096).await {
            if (200..300).contains(&r.status) {
                svc.health.push(PathProbe {
                    path: path.to_string(),
                    status: r.status,
                    latency_ms: round1(r.latency_ms),
                });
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
    svc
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
            },
            vec![],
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

    #[test]
    fn port_lists_are_bounded() {
        assert_eq!(check_ports(&[8080, 80, 80]).unwrap(), [80, 8080]);
        assert!(check_ports(&[]).is_err());
        assert!(check_ports(&(1..=20).collect::<Vec<_>>()).is_err());
    }
}
