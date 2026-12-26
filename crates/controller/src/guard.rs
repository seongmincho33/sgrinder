//! Keeps other web sites away from the API.
//!
//! The controller has no login, so a page the user happens to visit must not be able to
//! talk to it through the user's browser: neither directly (cross-site requests and
//! WebSockets) nor by pointing its own name at this machine (DNS rebinding).

use axum::extract::{Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;

pub struct Guard {
    /// Listening on this machine only: just local names and `allowed` are valid.
    local_only: bool,
    allowed: Vec<String>,
}

impl Guard {
    pub fn new(listen: SocketAddr, allowed: &[String]) -> Arc<Self> {
        Arc::new(Self {
            local_only: listen.ip().is_loopback(),
            allowed: allowed
                .iter()
                .map(|h| h.trim().to_ascii_lowercase())
                .filter(|h| !h.is_empty())
                .collect(),
        })
    }

    fn check(&self, h: &HeaderMap) -> Result<(), String> {
        let get = |name: &str| h.get(name).and_then(|v| v.to_str().ok());
        let host = get("host").unwrap_or("");
        if self.local_only && !host.is_empty() && !is_local(host) && !self.is_allowed(host) {
            let name = host_name(host);
            return Err(format!(
                "sgrinder doesn't answer to the name {name}. To allow it, start sgrinder with --allowed-host {name}"
            ));
        }
        // Programs other than browsers send no Origin.
        let Some(origin) = get("origin") else {
            return Ok(());
        };
        let from = origin.split_once("://").map_or("", |(_, rest)| rest);
        let same = |to: &str| !from.is_empty() && from.eq_ignore_ascii_case(to.trim());
        // A page cannot set the last two headers on a request to another site: the first
        // needs our permission (CORS), and only the browser itself writes the second.
        let forwarded = get("x-forwarded-host").and_then(|v| v.split(',').next());
        if same(host)
            || forwarded.is_some_and(same)
            || get("sec-fetch-site") == Some("same-origin")
            || self.is_allowed(from)
        {
            return Ok(());
        }
        Err(format!(
            "Requests from another web site are refused: {origin}"
        ))
    }

    fn is_allowed(&self, host: &str) -> bool {
        self.allowed.contains(&host_name(host).to_ascii_lowercase())
    }
}

/// The host without its port.
fn host_name(host: &str) -> &str {
    if let Some(v6) = host.strip_prefix('[') {
        return v6.split(']').next().unwrap_or(v6);
    }
    host.split(':').next().unwrap_or(host)
}

fn is_local(host: &str) -> bool {
    let name = host_name(host);
    name.eq_ignore_ascii_case("localhost") || name.parse::<IpAddr>().is_ok()
}

pub async fn check(State(g): State<Arc<Guard>>, req: Request, next: Next) -> Response {
    let path = req.uri().path();
    // Load tests may send any header to the practice server.
    let guarded = (path.starts_with("/api/") && !path.starts_with("/api/practice/"))
        || path.starts_with("/mcp");
    if guarded {
        if let Err(why) = g.check(req.headers()) {
            let body = axum::Json(serde_json::json!({ "error": why }));
            return (StatusCode::FORBIDDEN, body).into_response();
        }
    }
    next.run(req).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(listen: &str, allowed: &[&str], headers: &[(&'static str, &str)]) -> bool {
        let mut h = HeaderMap::new();
        for (k, v) in headers {
            h.insert(*k, v.parse().unwrap());
        }
        let allowed: Vec<String> = allowed.iter().map(|s| s.to_string()).collect();
        Guard::new(listen.parse().unwrap(), &allowed)
            .check(&h)
            .is_ok()
    }

    #[test]
    fn only_pages_of_this_controller_may_call_it() {
        let local = "127.0.0.1:7777";
        let open = "0.0.0.0:7777";
        let host = ("host", "localhost:7777");
        assert!(ok(local, &[], &[host]));
        assert!(ok(local, &[], &[host, ("origin", "http://localhost:7777")]));
        assert!(!ok(local, &[], &[host, ("origin", "https://evil.example")]));
        assert!(!ok(local, &[], &[host, ("origin", "null")]));
        // Another program's page on the same machine is another site too.
        assert!(!ok(
            local,
            &[],
            &[host, ("origin", "http://localhost:3000")]
        ));
        assert!(!ok(open, &[], &[host, ("origin", "https://evil.example")]));
    }

    #[test]
    fn a_foreign_name_for_this_machine_is_refused() {
        let evil = [
            ("host", "evil.example:7777"),
            ("origin", "http://evil.example:7777"),
        ];
        assert!(!ok("127.0.0.1:7777", &[], &evil));
        assert!(!ok("[::1]:7777", &[], &evil[..1]));
        assert!(ok("[::1]:7777", &[], &[("host", "[::1]:7777")]));
        // Open to the network, any name may be a real one.
        let real = [
            ("host", "load.corp:7777"),
            ("origin", "http://load.corp:7777"),
        ];
        assert!(ok("0.0.0.0:7777", &[], &real));
        assert!(ok("127.0.0.1:7777", &["load.corp"], &real));
    }

    #[test]
    fn works_behind_a_reverse_proxy() {
        let l = "127.0.0.1:7777";
        let (host, origin) = (("host", "127.0.0.1:7777"), ("origin", "https://load.corp"));
        assert!(!ok(l, &[], &[host, origin]));
        assert!(ok(l, &["load.corp"], &[host, origin]));
        assert!(ok(
            l,
            &[],
            &[host, origin, ("x-forwarded-host", "load.corp")]
        ));
    }
}
