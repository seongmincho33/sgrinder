//! AI assistant against a fake Claude API: the key is checked and never echoed,
//! tools run through the controller, and tools that send traffic wait for approval.

use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};
use sgrinder_controller::server::{build, ServeConfig};
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

const KEY: &str = "sk-ant-good-SECRETVALUE-9876";

#[derive(Default)]
struct Fake {
    replies: Mutex<Vec<Vec<Value>>>,
    requests: Mutex<Vec<Value>>,
}

fn sse(events: &[Value]) -> String {
    events
        .iter()
        .map(|e| format!("event: {}\ndata: {}\n\n", e["type"].as_str().unwrap(), e))
        .collect()
}

fn text_reply(text: &str) -> Vec<Value> {
    vec![
        json!({"type":"message_start","message":{"model":"claude-sonnet-5-5"}}),
        json!({"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}),
        json!({"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"생각"}}),
        json!({"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig1"}}),
        json!({"type":"content_block_stop","index":0}),
        json!({"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}),
        json!({"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":text}}),
        json!({"type":"content_block_stop","index":1}),
        json!({"type":"message_delta","delta":{"stop_reason":"end_turn"}}),
        json!({"type":"message_stop"}),
    ]
}

fn tool_reply(id: &str, name: &str, input: Value) -> Vec<Value> {
    let s = input.to_string();
    let (a, b) = s.split_at(s.len() / 2);
    vec![
        json!({"type":"message_start","message":{"model":"claude-sonnet-5-5"}}),
        json!({"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}),
        json!({"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"확인해 볼게요."}}),
        json!({"type":"content_block_stop","index":0}),
        json!({"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":id,"name":name,"input":{}}}),
        json!({"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":a}}),
        json!({"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":b}}),
        json!({"type":"content_block_stop","index":1}),
        json!({"type":"message_delta","delta":{"stop_reason":"tool_use"}}),
        json!({"type":"message_stop"}),
    ]
}

async fn fake_messages(
    State(f): State<Arc<Fake>>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> impl IntoResponse {
    assert_eq!(headers["x-api-key"], KEY);
    assert_eq!(body["model"], "claude-sonnet-5-5");
    assert_eq!(body["stream"], true);
    f.requests.lock().unwrap().push(body);
    let reply = f.replies.lock().unwrap().remove(0);
    ([("content-type", "text/event-stream")], sse(&reply))
}

async fn fake_model(headers: HeaderMap, Path(m): Path<String>) -> (StatusCode, Json<Value>) {
    if headers["x-api-key"] != KEY {
        (StatusCode::UNAUTHORIZED, Json(json!({})))
    } else if m == "claude-typo-1" {
        (
            StatusCode::NOT_FOUND,
            Json(json!({"type":"error","error":{"type":"not_found_error","message":"model"}})),
        )
    } else {
        (StatusCode::OK, Json(json!({ "id": m })))
    }
}

async fn serve(router: Router) -> String {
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

async fn call(c: &reqwest::Client, method: &str, url: String, body: Value) -> (u16, String) {
    let res = c
        .request(method.parse().unwrap(), url)
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .unwrap();
    (res.status().as_u16(), res.text().await.unwrap())
}

fn events(ndjson: &str) -> Vec<Value> {
    ndjson
        .lines()
        .filter(|l| !l.is_empty())
        .map(|l| serde_json::from_str(l).unwrap())
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn assistant_chat_with_tools_and_confirmation() {
    let fake = Arc::new(Fake::default());
    let fake_url = serve(
        Router::new()
            .route("/v1/messages", post(fake_messages))
            .route("/v1/models/{m}", get(fake_model))
            .with_state(fake.clone()),
    )
    .await;
    // This test binary is the only user of the variable.
    std::env::set_var("ANTHROPIC_BASE_URL", &fake_url);

    let (router, _app) = build(&ServeConfig {
        listen: "127.0.0.1:0".parse().unwrap(),
        web_dir: None,
        data_dir: None,
        require_approval: false,
    })
    .unwrap();
    let base = serve(router).await;
    let c = reqwest::Client::new();

    // No key yet.
    let (s, _) = call(
        &c,
        "POST",
        format!("{base}/api/assistant/chat"),
        json!({"input": "hi"}),
    )
    .await;
    assert_eq!(s, 412);

    // A wrong key is rejected, a good one is stored and never shown again.
    let (s, _) = call(
        &c,
        "PUT",
        format!("{base}/api/assistant/settings"),
        json!({"api_key": "sk-ant-bad"}),
    )
    .await;
    assert_eq!(s, 400);
    let (s, body) = call(
        &c,
        "PUT",
        format!("{base}/api/assistant/settings"),
        json!({"api_key": KEY}),
    )
    .await;
    assert_eq!(s, 200, "{body}");
    assert!(!body.contains("SECRETVALUE"));
    let (_, body) = call(
        &c,
        "GET",
        format!("{base}/api/assistant/settings"),
        json!(null),
    )
    .await;
    let v: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(v["configured"], true);
    assert_eq!(v["key_hint"], "…9876");
    assert_eq!(v["model"], "claude-sonnet-5-5");
    assert!(!body.contains("SECRETVALUE"));

    // Any Claude model ID can be typed in; ones the API does not know are refused.
    let put_model = |m: &'static str| {
        call(
            &c,
            "PUT",
            format!("{base}/api/assistant/settings"),
            json!({ "model": m }),
        )
    };
    for (model, status) in [
        ("claude-typo-1", 400),
        ("gpt-4", 400),
        ("claude-x/../y", 400),
        (" claude-opus-9 ", 200),
        ("claude-sonnet-5-5", 200),
    ] {
        let (s, body) = put_model(model).await;
        assert_eq!(s, status, "{model}: {body}");
        if s == 200 {
            let v: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(v["settings"]["model"], model.trim());
            assert_eq!(v["warning"], Value::Null);
        }
    }

    // A read-only tool runs on its own.
    fake.replies.lock().unwrap().extend([
        tool_reply("t1", "list_agents", json!({})),
        text_reply("연결된 에이전트가 없습니다."),
    ]);
    let (s, body) = call(
        &c,
        "POST",
        format!("{base}/api/assistant/chat"),
        json!({"messages": [], "input": "에이전트 보여줘", "context": {"path": "/agents", "title": "에이전트"}}),
    )
    .await;
    assert_eq!(s, 200);
    assert!(!body.contains("SECRETVALUE"));
    let ev = events(&body);
    assert!(ev
        .iter()
        .any(|e| e["type"] == "tool_end" && e["name"] == "list_agents" && e["ok"] == true));
    let text: String = ev
        .iter()
        .filter(|e| e["type"] == "text")
        .map(|e| e["text"].as_str().unwrap())
        .collect();
    assert_eq!(text, "확인해 볼게요.연결된 에이전트가 없습니다.");
    let done = ev.last().unwrap();
    assert_eq!(done["type"], "done");
    assert_eq!(done["pending"], false);
    let history = done["messages"].as_array().unwrap().clone();
    assert_eq!(history.len(), 4);
    assert!(history[0]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("<page_context>"));
    assert_eq!(history[2]["content"][0]["type"], "tool_result");
    assert_eq!(
        history[3]["content"][0]["signature"], "sig1",
        "thinking blocks are kept"
    );
    {
        let reqs = fake.requests.lock().unwrap();
        assert_eq!(reqs.len(), 2);
        assert_eq!(reqs[0]["fallbacks"], "default");
        assert!(reqs[0]["tools"].as_array().unwrap().len() >= 9);
    }

    // Starting a test waits for the user's approval.
    call(
        &c,
        "PUT",
        format!("{base}/api/scripts/file"),
        json!({"path": "ci/x.lua", "content": "function run(vu)\n  http.get(\"http://127.0.0.1:9/\")\nend\n", "message": "ci"}),
    )
    .await;
    fake.replies.lock().unwrap().push(tool_reply(
        "t2",
        "create_test",
        json!({"name": "smoke", "script_path": "ci/x.lua", "vusers_per_agent": 2, "duration": "5s"}),
    ));
    let (_, body) = call(
        &c,
        "POST",
        format!("{base}/api/assistant/chat"),
        json!({"messages": history, "input": "테스트 시작해줘"}),
    )
    .await;
    let ev = events(&body);
    let confirm = ev
        .iter()
        .find(|e| e["type"] == "confirm")
        .expect("confirm event");
    let item = &confirm["items"][0];
    assert_eq!(item["tool"], "create_test");
    assert_eq!(item["targets"], json!(["http://127.0.0.1:9"]));
    let done = ev.last().unwrap();
    assert_eq!(done["pending"], true);
    let history = done["messages"].as_array().unwrap().clone();
    let (_, tests) = call(&c, "GET", format!("{base}/api/tests"), json!(null)).await;
    assert_eq!(
        serde_json::from_str::<Value>(&tests).unwrap()["total"],
        0,
        "nothing starts without approval"
    );

    // Rejected: nothing runs, Claude is told so.
    fake.replies
        .lock()
        .unwrap()
        .push(text_reply("알겠습니다. 시작하지 않을게요."));
    let (_, body) = call(
        &c,
        "POST",
        format!("{base}/api/assistant/chat"),
        json!({"messages": history, "decisions": [{"id": "t2", "approved": false}]}),
    )
    .await;
    let ev = events(&body);
    assert_eq!(ev.last().unwrap()["pending"], false);
    let (_, tests) = call(&c, "GET", format!("{base}/api/tests"), json!(null)).await;
    assert_eq!(serde_json::from_str::<Value>(&tests).unwrap()["total"], 0);
    let last_req = fake.requests.lock().unwrap().last().unwrap().clone();
    let last_user = last_req["messages"]
        .as_array()
        .unwrap()
        .last()
        .unwrap()
        .clone();
    assert_eq!(last_user["content"][0]["tool_use_id"], "t2");
    assert_eq!(last_user["content"][0]["is_error"], true);

    // Approved: the test is created.
    let mut history = ev.last().unwrap()["messages"].as_array().unwrap().clone();
    fake.replies.lock().unwrap().push(tool_reply(
        "t3",
        "create_test",
        json!({"name": "smoke", "script_path": "ci/x.lua", "vusers_per_agent": 2, "duration": "5s"}),
    ));
    let (_, body) = call(
        &c,
        "POST",
        format!("{base}/api/assistant/chat"),
        json!({"messages": history, "input": "다시 시작해줘"}),
    )
    .await;
    history = events(&body).last().unwrap()["messages"]
        .as_array()
        .unwrap()
        .clone();
    fake.replies
        .lock()
        .unwrap()
        .push(text_reply("시작했습니다."));
    let (_, body) = call(
        &c,
        "POST",
        format!("{base}/api/assistant/chat"),
        json!({"messages": history, "decisions": [{"id": "t3", "approved": true}]}),
    )
    .await;
    let ev = events(&body);
    assert!(
        ev.iter()
            .any(|e| e["type"] == "tool_end" && e["name"] == "create_test" && e["ok"] == true),
        "{body}"
    );
    let (_, tests) = call(&c, "GET", format!("{base}/api/tests"), json!(null)).await;
    assert_eq!(serde_json::from_str::<Value>(&tests).unwrap()["total"], 1);

    // Decisions without anything pending are refused.
    let history = ev.last().unwrap()["messages"].clone();
    let (_, body) = call(
        &c,
        "POST",
        format!("{base}/api/assistant/chat"),
        json!({"messages": history, "decisions": [{"id": "t3", "approved": true}]}),
    )
    .await;
    assert!(events(&body).iter().any(|e| e["type"] == "error"));
    let (_, tests) = call(&c, "GET", format!("{base}/api/tests"), json!(null)).await;
    assert_eq!(
        serde_json::from_str::<Value>(&tests).unwrap()["total"],
        1,
        "no second start"
    );

    // Actions on the open page are handed to the browser, and its answer goes back to Claude.
    let screen_input = json!({"fields": [{"id": "goal-p95", "value": 300}], "note": "x"});
    fake.replies
        .lock()
        .unwrap()
        .push(tool_reply("s1", "set_fields", screen_input.clone()));
    let (_, body) = call(
        &c,
        "POST",
        format!("{base}/api/assistant/chat"),
        json!({"messages": [], "input": "p95 목표를 300ms로 바꿔 줘"}),
    )
    .await;
    let ev = events(&body);
    let screen = ev.iter().find(|e| e["type"] == "screen").expect("screen");
    assert_eq!(
        screen["calls"],
        json!([{"id": "s1", "name": "set_fields", "input": screen_input}])
    );
    assert!(!ev.iter().any(|e| e["type"] == "tool_start"));
    assert_eq!(ev.last().unwrap()["pending"], true);
    let history = ev.last().unwrap()["messages"].clone();
    let last_result = || {
        let r = fake.requests.lock().unwrap().last().unwrap().clone();
        r["messages"].as_array().unwrap().last().unwrap()["content"][0].clone()
    };

    fake.replies.lock().unwrap().push(text_reply("바꿨어요."));
    let (_, body) = call(
        &c,
        "POST",
        format!("{base}/api/assistant/chat"),
        json!({"messages": history, "screen_results": [{"id": "s1", "ok": true, "content": {"changed": [{"id": "goal-p95"}]}}]}),
    )
    .await;
    assert_eq!(events(&body).last().unwrap()["pending"], false);
    let r = last_result();
    assert_eq!(r["tool_use_id"], "s1");
    assert_eq!(r["content"], r#"{"changed":[{"id":"goal-p95"}]}"#);
    assert!(r["is_error"].is_null());

    // Without a result (the page was closed), Claude is told that it did not run.
    fake.replies
        .lock()
        .unwrap()
        .push(text_reply("다시 해 볼게요."));
    call(
        &c,
        "POST",
        format!("{base}/api/assistant/chat"),
        json!({"messages": history, "input": "됐어?"}),
    )
    .await;
    assert_eq!(last_result()["is_error"], true);
}
