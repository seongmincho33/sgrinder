//! Turns a discovered service into a suggestion: what it looks like, which GET
//! endpoints are safe to start with, and a small Lua script to begin from.

use super::Service;
use serde::Serialize;

#[derive(Serialize, Clone, Debug)]
pub struct Recommendation {
    /// Short label: "API 서버 (OpenAPI)", "웹 서버", ...
    pub kind: String,
    /// One sentence on why these endpoints.
    pub reason: String,
    /// Paths the script requests, in order.
    pub endpoints: Vec<String>,
    /// Suggested script, or None when nothing is safe to call without input.
    pub script: Option<String>,
    /// Suggested path in the script repository.
    pub script_path: String,
}

const MAX_SCRIPT_ENDPOINTS: usize = 5;

/// Paths that go into a script literal unchanged.
fn safe_path(p: &str) -> bool {
    p.starts_with('/')
        && p.len() <= 200
        && p.chars()
            .all(|c| c.is_ascii_alphanumeric() || "/-_.~%".contains(c))
}

/// Read-only looking GETs: skip anything that sounds like it changes state.
fn looks_harmless(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    ![
        "logout", "delete", "remove", "reset", "shutdown", "restart", "refresh", "flush", "clear",
        "kill",
    ]
    .iter()
    .any(|w| p.contains(w))
}

pub fn recommend(s: &Service) -> Recommendation {
    let script_path = format!(
        "discovered/{}-{}.lua",
        s.host.replace(['.', ':'], "-"),
        s.port
    );
    if s.base_url.is_empty() {
        return Recommendation {
            kind: "HTTP 아님".into(),
            reason: "HTTP 로 답하지 않아 sgrinder 로 부하를 줄 수 없습니다 (DB, 캐시 같은 서비스일 수 있어요)".into(),
            endpoints: vec![],
            script: None,
            script_path,
        };
    }
    let mut eps: Vec<String> = vec![];
    let mut kind = "웹 서버".to_string();
    let mut reason;
    if let Some(doc) = &s.openapi {
        kind = "API 서버 (OpenAPI)".into();
        let mut free: Vec<&str> = doc
            .endpoints
            .iter()
            .filter(|e| e.method == "GET" && !e.needs_input)
            .map(|e| e.path.as_str())
            .filter(|p| safe_path(p) && looks_harmless(p))
            .filter(|p| {
                !p.contains("actuator") && !p.contains("swagger") && !p.contains("api-docs")
            })
            .collect();
        // Collections before singletons, short paths first.
        free.sort_by_key(|p| (p.matches('/').count(), p.len()));
        free.dedup();
        eps.extend(
            free.into_iter()
                .take(MAX_SCRIPT_ENDPOINTS)
                .map(str::to_string),
        );
        reason = format!(
            "OpenAPI 문서({})에 엔드포인트 {}개가 있고, 그중 입력 없이 부를 수 있는 GET {}개로 시작해요",
            doc.source,
            doc.total_endpoints,
            eps.len()
        );
    } else if s.status.is_some_and(|c| (200..400).contains(&c)) {
        eps.push("/".into());
        reason = "첫 화면(/)이 응답해서 그 페이지부터 시작해요".into();
    } else {
        reason = format!(
            "첫 화면이 {} 으로 답해서 헬스 체크만 부를 수 있어요",
            s.status.map(|c| c.to_string()).unwrap_or_default()
        );
    }
    if eps.is_empty() {
        if let Some(h) = s.health.first() {
            if s.openapi.is_none() && !s.status.is_some_and(|c| (200..400).contains(&c)) {
                kind = "헬스 체크만 열린 서버".into();
            }
            eps.push(h.path.clone());
            reason = format!(
                "입력 없이 부를 수 있는 API 가 없어 헬스 체크({})로 시작해요",
                h.path
            );
        }
    } else if let Some(h) = s.health.first() {
        if eps.len() < MAX_SCRIPT_ENDPOINTS && !eps.contains(&h.path) {
            eps.push(h.path.clone());
        }
    }
    let script = (!eps.is_empty()).then(|| script(s, &eps));
    if script.is_none() {
        reason = "입력 없이 부를 수 있는 GET 엔드포인트를 찾지 못했어요. 스크립트를 직접 써야 해요"
            .into();
    }
    Recommendation {
        kind,
        reason,
        endpoints: eps,
        script,
        script_path,
    }
}

fn lua_comment(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(100).collect()
}

fn script(s: &Service, eps: &[String]) -> String {
    let label = s
        .openapi
        .as_ref()
        .and_then(|d| d.title.clone())
        .or_else(|| s.title.clone())
        .map(|t| format!(" ({})", lua_comment(&t)))
        .unwrap_or_default();
    let mut out = format!(
        "-- 주변 서버 탐색으로 만든 스크립트: {}{label}\n\
         -- 작은 규모로 먼저 돌려 보고, 결과를 본 뒤 vuser 를 늘리세요.\n\
         options = {{ vusers = 10, duration = \"1m\", ramp_up = \"10s\"{} }}\n\n\
         local BASE = \"{}\"\n\nfunction run(vu)\n",
        s.base_url,
        if s.scheme == "https" {
            ", insecure = true"
        } else {
            ""
        },
        s.base_url,
    );
    for p in eps {
        out.push_str(&format!(
            "  local res = http.get(BASE .. \"{p}\", {{ name = \"GET {p}\" }})\n  check(res.status >= 200 and res.status < 400, \"GET {p} 성공\")\n"
        ));
    }
    out.push_str("  sleep(1)\nend\n");
    out
}

#[cfg(test)]
mod tests {
    use super::super::{ApiDoc, Endpoint, PathProbe};
    use super::*;

    fn svc() -> Service {
        Service {
            host: "10.0.1.7".into(),
            port: 8080,
            scheme: "http".into(),
            base_url: "http://10.0.1.7:8080".into(),
            status: Some(404),
            server: None,
            title: None,
            content_type: None,
            latency_ms: Some(2.0),
            health: vec![PathProbe {
                path: "/actuator/health".into(),
                status: 200,
                latency_ms: 1.0,
            }],
            openapi: None,
            error: None,
            is_self: false,
        }
    }

    #[test]
    fn prefers_safe_openapi_gets_and_adds_health() {
        let mut s = svc();
        let ep = |m: &str, p: &str, n: bool| Endpoint {
            method: m.into(),
            path: p.into(),
            summary: None,
            needs_input: n,
        };
        s.openapi = Some(ApiDoc {
            source: "/v3/api-docs".into(),
            spec: "3.0.1".into(),
            title: Some("LAS".into()),
            version: None,
            total_endpoints: 5,
            endpoints: vec![
                ep("GET", "/api/books/popular", false),
                ep("GET", "/api/books", false),
                ep("GET", "/api/books/{id}", true),
                ep("POST", "/api/books", true),
                ep("GET", "/api/cache/clear", false),
            ],
        });
        let r = recommend(&s);
        assert_eq!(
            r.endpoints,
            ["/api/books", "/api/books/popular", "/actuator/health"]
        );
        let script = r.script.unwrap();
        assert!(script.contains("local BASE = \"http://10.0.1.7:8080\""));
        assert!(script.contains("http.get(BASE .. \"/api/books\""));
        assert!(sgrinder_engine::script::read_options(&script, "@t").is_ok());
        assert_eq!(r.script_path, "discovered/10-0-1-7-8080.lua");
    }

    #[test]
    fn falls_back_to_health_check() {
        let r = recommend(&svc());
        assert_eq!(r.kind, "헬스 체크만 열린 서버");
        assert_eq!(r.endpoints, ["/actuator/health"]);
    }
}
