//! Controller + two agents + target server in one process: a distributed test must
//! produce one merged report, and stopping must work.

use sgrinder_controller::agent::{run_agent, AgentConfig};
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

async fn json(
    c: &reqwest::Client,
    method: &str,
    url: String,
    body: Option<String>,
) -> serde_json::Value {
    let mut r = c.request(method.parse().unwrap(), url);
    if let Some(b) = body {
        r = r.header("content-type", "application/json").body(b);
    }
    let res = r.send().await.unwrap();
    let status = res.status();
    let text = res.text().await.unwrap();
    assert!(status.is_success(), "{status}: {text}");
    if text.is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::from_str(&text).unwrap()
    }
}

fn config(agents: u64, duration: &str) -> String {
    serde_json::json!({
        "name": "e2e", "description": "", "tags": ["ci"], "scheduled_at_unix_ms": null,
        "config": {
            "agents": agents, "vusers_per_agent": 3, "region": null,
            "script_path": "ci/test.lua", "script_revision": null, "target_hosts": [],
            "threshold": "duration", "duration": duration, "iterations": null,
            "ramp_up": {"enabled": false, "initial": 0, "step": 1, "initial_sleep": "0s", "interval": "1s"},
            "sampling_interval": 1, "ignore_samples": 0, "safe_distribution": false,
            "ignore_too_many_errors": false, "param": "", "graceful_stop": "2s",
            "timeout": "5s", "insecure": false
        }
    })
    .to_string()
}

async fn wait_done(c: &reqwest::Client, base: &str, id: &str) -> serde_json::Value {
    for _ in 0..200 {
        let t = json(c, "GET", format!("{base}/api/tests/{id}"), None).await;
        let s = t["status"].as_str().unwrap().to_string();
        if ["finished", "stopped", "failed", "canceled"].contains(&s.as_str()) {
            return t;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("test did not finish");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn distributed_test_merges_agents_and_can_stop() {
    let target = sgrinder_engine::target::start("127.0.0.1:0".parse().unwrap())
        .await
        .unwrap();
    let base = start_controller().await;
    for name in ["a1", "a2"] {
        let cfg = AgentConfig {
            controller: base.clone(),
            name: name.into(),
            region: "default".into(),
            allow_discovery: true,
        };
        tokio::spawn(run_agent(cfg));
    }
    let c = reqwest::Client::new();
    for _ in 0..100 {
        let a = json(&c, "GET", format!("{base}/api/agents"), None).await;
        if a.as_array().unwrap().len() == 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }

    let script = format!(
        "options = {{ vusers = 1, duration = \"1s\" }}\nfunction run(vu)\n  local r = http.get(\"{}/?delay_ms=5\", {{ name = \"home\" }})\n  check(r.status == 200, \"ok\")\nend\n",
        target.url()
    );
    json(
        &c,
        "PUT",
        format!("{base}/api/scripts/file"),
        Some(
            serde_json::json!({"path": "ci/test.lua", "content": script, "message": "ci"})
                .to_string(),
        ),
    )
    .await;

    // Not enough agents: fails fast with a reason.
    let t = json(
        &c,
        "POST",
        format!("{base}/api/tests"),
        Some(config(3, "2s")),
    )
    .await;
    let t = wait_done(&c, &base, t["id"].as_str().unwrap()).await;
    assert_eq!(t["status"], "failed");

    // Two agents, merged report.
    let t = json(
        &c,
        "POST",
        format!("{base}/api/tests"),
        Some(config(2, "2s")),
    )
    .await;
    let t = wait_done(&c, &base, t["id"].as_str().unwrap()).await;
    assert_eq!(t["status"], "finished", "{t}");
    let r = &t["report"];
    let count = r["total"]["count"].as_u64().unwrap();
    assert!(count > 50, "too few requests: {count}");
    assert_eq!(r["requests"]["home"]["count"].as_u64().unwrap(), count);
    assert_eq!(r["total"]["statuses"]["200"].as_u64().unwrap(), count);
    assert_eq!(r["checks"]["ok"]["fails"].as_u64().unwrap(), 0);
    assert!(r["total"]["p99_ms"].as_f64().unwrap() >= 5.0);
    assert_eq!(r["monitors"].as_array().unwrap().len(), 2);

    // Save only, edit, then run from the saved test.
    let save_only = |agents: u64, d: &str| {
        let mut v: serde_json::Value = serde_json::from_str(&config(agents, d)).unwrap();
        v["start"] = serde_json::json!(false);
        v.to_string()
    };
    let t = json(
        &c,
        "POST",
        format!("{base}/api/tests"),
        Some(save_only(2, "5s")),
    )
    .await;
    assert_eq!(t["status"], "ready", "{t}");
    let id = t["id"].as_str().unwrap().to_string();
    tokio::time::sleep(Duration::from_millis(300)).await;
    let t = json(&c, "GET", format!("{base}/api/tests/{id}"), None).await;
    assert_eq!(t["status"], "ready", "saved test must not start by itself");
    let t = json(
        &c,
        "PUT",
        format!("{base}/api/tests/{id}"),
        Some(save_only(2, "2s")),
    )
    .await;
    assert_eq!(t["config"]["duration"], "2s");
    json(&c, "POST", format!("{base}/api/tests/{id}/start"), None).await;
    let t = wait_done(&c, &base, &id).await;
    assert_eq!(t["status"], "finished", "{t}");
    let r = c
        .put(format!("{base}/api/tests/{id}"))
        .header("content-type", "application/json")
        .body(save_only(2, "3s"))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 409, "a test that already ran cannot be edited");

    // Stop a long test early.
    let t = json(
        &c,
        "POST",
        format!("{base}/api/tests"),
        Some(config(2, "1m")),
    )
    .await;
    let id = t["id"].as_str().unwrap().to_string();
    tokio::time::sleep(Duration::from_millis(1500)).await;
    json(&c, "POST", format!("{base}/api/tests/{id}/stop"), None).await;
    let t = wait_done(&c, &base, &id).await;
    assert_eq!(t["status"], "stopped");
    assert!(t["report"]["duration_secs"].as_f64().unwrap() < 15.0);

    // A script whose init always fails (e.g. a wrong login) ends early as failed.
    json(
        &c,
        "PUT",
        format!("{base}/api/scripts/file"),
        Some(
            serde_json::json!({
                "path": "ci/bad-login.lua",
                "content": "function init(vu) error(\"login failed\") end\nfunction run(vu) end\n",
                "message": "ci"
            })
            .to_string(),
        ),
    )
    .await;
    let mut v: serde_json::Value = serde_json::from_str(&config(2, "1m")).unwrap();
    v["config"]["script_path"] = serde_json::json!("ci/bad-login.lua");
    let t = json(&c, "POST", format!("{base}/api/tests"), Some(v.to_string())).await;
    let t = wait_done(&c, &base, t["id"].as_str().unwrap()).await;
    assert_eq!(t["status"], "failed", "{t}");
    assert_eq!(t["report"]["end_reason"], "init_failed", "{t}");
    assert!(t["report"]["duration_secs"].as_f64().unwrap() < 15.0);

    // Agents are free again.
    let agents = json(&c, "GET", format!("{base}/api/agents"), None).await;
    for a in agents.as_array().unwrap() {
        assert_eq!(a["state"], "ready");
    }
}
