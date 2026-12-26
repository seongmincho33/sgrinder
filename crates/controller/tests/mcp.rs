//! MCP endpoint over real HTTP: token, both protocol eras, header checks, and a tool
//! that waits for a person's approval in the web UI.

use serde_json::{json, Value};
use sgrinder_controller::server::{build, ServeConfig};
use std::net::SocketAddr;
use std::time::Duration;

async fn start_controller() -> String {
    let (router, _app) = build(&ServeConfig {
        listen: "127.0.0.1:0".parse().unwrap(),
        web_dir: None,
        data_dir: None,
        require_approval: false,
    })
    .unwrap();
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(
            l,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        .unwrap()
    });
    format!("http://{addr}")
}

const MODERN: &str = "2026-07-28";

fn modern(method: &str, params: Value) -> Value {
    let mut p = params;
    p["_meta"] = json!({
        "io.modelcontextprotocol/protocolVersion": MODERN,
        "io.modelcontextprotocol/clientInfo": { "name": "test-client", "version": "1" },
        "io.modelcontextprotocol/clientCapabilities": {},
    });
    json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": p })
}

async fn post(
    c: &reqwest::Client,
    base: &str,
    token: Option<&str>,
    headers: &[(&str, &str)],
    body: &Value,
) -> (u16, Value) {
    let mut r = c
        .post(format!("{base}/mcp"))
        .header("content-type", "application/json")
        .header("accept", "application/json, text/event-stream");
    if let Some(t) = token {
        r = r.header("authorization", format!("Bearer {t}"));
    }
    for (k, v) in headers {
        r = r.header(*k, *v);
    }
    let res = r.body(body.to_string()).send().await.unwrap();
    let status = res.status().as_u16();
    let text = res.text().await.unwrap();
    (status, serde_json::from_str(&text).unwrap_or(Value::Null))
}

async fn modern_call(
    c: &reqwest::Client,
    base: &str,
    token: &str,
    name: &str,
    args: Value,
) -> (u16, Value) {
    post(
        c,
        base,
        Some(token),
        &[
            ("mcp-protocol-version", MODERN),
            ("mcp-method", "tools/call"),
            ("mcp-name", name),
        ],
        &modern("tools/call", json!({ "name": name, "arguments": args })),
    )
    .await
}

#[tokio::test]
async fn mcp_serves_both_eras_and_waits_for_approval() {
    let base = start_controller().await;
    let c = reqwest::Client::new();

    // Off until a token is issued.
    let (s, _) = post(
        &c,
        &base,
        Some("nope"),
        &[],
        &json!({"jsonrpc":"2.0","id":1,"method":"ping"}),
    )
    .await;
    assert_eq!(s, 401);
    let issued = c
        .post(format!("{base}/api/mcp/token"))
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap()
        .parse::<Value>()
        .unwrap();
    let token = issued["token"].as_str().unwrap().to_string();
    assert_eq!(issued["settings"]["enabled"], true);
    let (s, _) = post(
        &c,
        &base,
        Some("sgr_wrong"),
        &[],
        &json!({"jsonrpc":"2.0","id":1,"method":"ping"}),
    )
    .await;
    assert_eq!(s, 401);

    // Legacy handshake.
    let (s, v) = post(
        &c,
        &base,
        Some(&token),
        &[],
        &json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"old","version":"1"}}}),
    )
    .await;
    assert_eq!(s, 200, "{v}");
    assert_eq!(v["result"]["protocolVersion"], "2025-06-18");
    assert!(v["result"]["instructions"]
        .as_str()
        .unwrap()
        .contains("http.get"));
    let (s, _) = post(
        &c,
        &base,
        Some(&token),
        &[],
        &json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
    )
    .await;
    assert_eq!(s, 202);
    let (s, v) = post(
        &c,
        &base,
        Some(&token),
        &[("mcp-protocol-version", "2025-06-18")],
        &json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
    )
    .await;
    assert_eq!(s, 200);
    assert!(v["result"]["tools"].as_array().unwrap().len() >= 12);

    // Modern, stateless.
    let (s, v) = post(
        &c,
        &base,
        Some(&token),
        &[
            ("mcp-protocol-version", MODERN),
            ("mcp-method", "server/discover"),
        ],
        &modern("server/discover", json!({})),
    )
    .await;
    assert_eq!(s, 200, "{v}");
    assert_eq!(v["result"]["resultType"], "complete");
    assert_eq!(v["result"]["supportedVersions"][0], MODERN);
    assert_eq!(
        v["result"]["_meta"]["io.modelcontextprotocol/serverInfo"]["name"],
        "sgrinder"
    );
    let (s, v) = post(
        &c,
        &base,
        Some(&token),
        &[
            ("mcp-protocol-version", MODERN),
            ("mcp-method", "tools/call"),
        ],
        &modern("tools/list", json!({})),
    )
    .await;
    assert_eq!((s, v["error"]["code"].as_i64()), (400, Some(-32020)));
    let (s, v) = post(
        &c,
        &base,
        Some(&token),
        &[
            ("mcp-protocol-version", "1900-01-01"),
            ("mcp-method", "tools/list"),
        ],
        &{
            let mut m = modern("tools/list", json!({}));
            m["params"]["_meta"]["io.modelcontextprotocol/protocolVersion"] = json!("1900-01-01");
            m
        },
    )
    .await;
    assert_eq!((s, v["error"]["code"].as_i64()), (400, Some(-32022)));
    let (s, v) = post(
        &c,
        &base,
        Some(&token),
        &[("mcp-protocol-version", MODERN), ("mcp-method", "nope/x")],
        &modern("nope/x", json!({})),
    )
    .await;
    assert_eq!((s, v["error"]["code"].as_i64()), (404, Some(-32601)));

    let (s, v) = modern_call(&c, &base, &token, "list_agents", json!({})).await;
    assert_eq!(s, 200);
    assert_eq!(v["result"]["isError"], false);
    assert_eq!(v["result"]["content"][0]["text"], "[]");

    // Neither asking for approval nor validating may let a script touch this machine.
    let marker = std::env::temp_dir().join(format!("sgrinder-escape-{}", std::process::id()));
    let _ = std::fs::remove_file(&marker);
    let escape = format!(
        "pcall(function() io.open({0:?}, 'w'):close() end)\n\
         pcall(function() os.execute('touch ' .. {0:?}) end)\n",
        marker.display().to_string()
    );
    let r = c
        .post(format!("{base}/api/scripts/validate"))
        .header("sec-fetch-site", "same-origin")
        .header("content-type", "application/json")
        .body(
            json!({ "content": format!("{escape}function run(vu)\n{escape}end\n"), "target_hosts": [] })
                .to_string(),
        )
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);
    let v: Value = r.text().await.unwrap().parse().unwrap();
    assert_eq!(v["ok"], true, "{v}");
    assert!(
        !marker.exists(),
        "validating ran a command or opened a file"
    );

    // A tool that sends traffic waits for a person.
    let call = {
        let (c, base, token) = (c.clone(), base.clone(), token.clone());
        tokio::spawn(async move {
            modern_call(
                &c,
                &base,
                &token,
                "save_script",
                json!({
                    "path": "mcp/demo.lua",
                    "content": format!(
                        "{escape}function run(vu)\n  http.get(\"http://10.0.1.7:8080/\")\nend\n"
                    ),
                    "message": "MCP 테스트",
                }),
            )
            .await
        })
    };
    let mut pending = Value::Null;
    for _ in 0..100 {
        pending = c
            .get(format!("{base}/api/mcp/approvals"))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap()
            .parse::<Value>()
            .unwrap();
        if pending.as_array().is_some_and(|a| !a.is_empty()) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let item = &pending[0];
    assert!(!marker.exists(), "the script ran before it was approved");
    assert_eq!(item["client"], "test-client");
    assert_eq!(item["item"]["targets"][0], "http://10.0.1.7:8080");
    let id = item["id"].as_str().unwrap();
    let url = format!("{base}/api/mcp/approvals/{id}");
    // Not from the web UI.
    let r = c
        .post(&url)
        .header("content-type", "application/json")
        .body(r#"{"approved":true}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 403);
    let r = c
        .post(&url)
        .header("sec-fetch-site", "same-origin")
        .header("content-type", "application/json")
        .body(r#"{"approved":true}"#)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);
    let (s, v) = call.await.unwrap();
    assert_eq!(s, 200);
    assert_eq!(v["result"]["isError"], false, "{v}");
    assert!(v["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("\"revision\": 1"));

    // Discovery is off by default, and the AI cannot start it then.
    let d = c
        .get(format!("{base}/api/discovery"))
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap()
        .parse::<Value>()
        .unwrap();
    assert_eq!(d["enabled"], false);
    let (_, v) = modern_call(&c, &base, &token, "discover_nearby", json!({})).await;
    assert_eq!(v["result"]["isError"], true);
    assert!(v["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("is off"));

    // Revoking turns the endpoint off again.
    c.delete(format!("{base}/api/mcp/token"))
        .send()
        .await
        .unwrap();
    let (s, _) = modern_call(&c, &base, &token, "list_agents", json!({})).await;
    assert_eq!(s, 401);
}
