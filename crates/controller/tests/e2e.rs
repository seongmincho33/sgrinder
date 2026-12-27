//! Controller + two agents + target server in one process: a distributed test must
//! produce one merged report, and stopping must work.

use sgrinder_controller::agent::{run_agent, AgentConfig};
use sgrinder_controller::server::{build, ServeConfig};
use std::net::SocketAddr;
use std::time::Duration;

async fn start_controller() -> String {
    let (router, _app) = build(&ServeConfig {
        listen: "127.0.0.1:0".parse().unwrap(),
        agent_key: Some("test-key".into()),
        ..Default::default()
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
            key: Some("test-key".into()),
            key_file: None,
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

    assert!(r["total"]["mttfb_ms"].as_f64().unwrap() >= 5.0, "{r}");

    // Phases of both agents are merged, and the heatmap holds every request once.
    let p = &r["total"]["phases"];
    assert_eq!(p["connects"], 6, "{p}");
    assert_eq!(p["all"]["requests"], count);
    assert_eq!(p["phases"][3]["phase"], "wait");
    assert!(p["phases"][3]["p50_ms"].as_f64().unwrap() >= 5.0, "{p}");
    let heat = &r["heatmap"];
    let cells = heat["cells"].as_array().unwrap();
    assert_eq!(
        cells.iter().map(|c| c[2].as_u64().unwrap()).sum::<u64>(),
        count
    );
    let len = |k: &str| heat[k].as_array().unwrap().len();
    assert_eq!(len("until_secs"), r["timeline"].as_array().unwrap().len());
    assert!(cells
        .iter()
        .all(|c| (c[1].as_u64().unwrap() as usize) < len("edges_ms") - 1));

    // A pinned host gets the load, `param` arrives, and a pin that could not work is
    // refused instead of ignored.
    let port = target.url().rsplit(':').next().unwrap().to_string();
    let pinned = format!(
        "function run(vu)\n  local r = http.get(\"http://shop.invalid:{port}/\")\n  check(r.status == 200 and param == \"p1\", \"pinned\")\n  sleep(0.05)\nend\n"
    );
    json(
        &c,
        "PUT",
        format!("{base}/api/scripts/file"),
        Some(
            serde_json::json!({"path": "ci/pin.lua", "content": pinned, "message": "ci"})
                .to_string(),
        ),
    )
    .await;
    let with_host = |domain: &str| {
        let mut v: serde_json::Value = serde_json::from_str(&config(2, "1s")).unwrap();
        v["config"]["script_path"] = serde_json::json!("ci/pin.lua");
        v["config"]["param"] = serde_json::json!("p1");
        v["config"]["target_hosts"] = serde_json::json!([{"domain": domain, "ip": "127.0.0.1"}]);
        v.to_string()
    };
    let t = json(
        &c,
        "POST",
        format!("{base}/api/tests"),
        Some(with_host("shop.invalid")),
    )
    .await;
    let t = wait_done(&c, &base, t["id"].as_str().unwrap()).await;
    let checks = &t["report"]["checks"]["pinned"];
    assert!(checks["passes"].as_u64().unwrap() > 0, "{t}");
    assert_eq!(checks["fails"], 0, "{t}");
    for bad in ["http://shop.invalid", "shop.invalid:8080", "10.0.0.1", ""] {
        let r = c
            .post(format!("{base}/api/tests"))
            .header("content-type", "application/json")
            .body(with_host(bad))
            .send()
            .await
            .unwrap();
        assert!(r.status().is_client_error(), "{bad:?} was accepted");
    }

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

    // ── env, secrets, data files, arrival rate, error samples, auto-stop ──
    json(
        &c,
        "PUT",
        format!("{base}/api/env"),
        Some(
            serde_json::json!([
                {"name": "BASE", "secret": false, "value": target.url()},
                {"name": "TOKEN", "secret": true, "value": "sekret-xyz"}
            ])
            .to_string(),
        ),
    )
    .await;
    let pubenv = json(&c, "GET", format!("{base}/api/env"), None).await;
    assert!(!pubenv.to_string().contains("sekret-xyz"), "{pubenv}");
    json(
        &c,
        "PUT",
        format!("{base}/api/scripts/file"),
        Some(serde_json::json!({"path": "ci/users.csv", "content": "id\n1\n2\n3\n4\n5\n6\n", "message": "ci"}).to_string()),
    )
    .await;
    let data_script = "local users = data.csv(\"users.csv\")\nfunction run(vu)\n  local u = users:for_vu(vu)\n  local r = http.get(env.BASE .. \"/?status=\" .. (u.id == \"6\" and 500 or 200) .. \"&t=\" .. env.TOKEN, { name = \"u\" })\nend\n";
    json(
        &c,
        "PUT",
        format!("{base}/api/scripts/file"),
        Some(
            serde_json::json!({"path": "ci/data.lua", "content": data_script, "message": "ci"})
                .to_string(),
        ),
    )
    .await;
    // Arrival rate 40/s split over 2 agents, 3 vusers each (ids 1..6 across agents).
    let mut v: serde_json::Value = serde_json::from_str(&config(2, "2s")).unwrap();
    v["config"]["script_path"] = serde_json::json!("ci/data.lua");
    v["config"]["load_model"] = serde_json::json!("rate");
    v["config"]["rate"] = serde_json::json!(40.0);
    v["config"]["ignore_too_many_errors"] = serde_json::json!(true);
    let t = json(&c, "POST", format!("{base}/api/tests"), Some(v.to_string())).await;
    assert_eq!(t["data_files"][0]["path"], "ci/users.csv", "{t}");
    let t = wait_done(&c, &base, t["id"].as_str().unwrap()).await;
    assert_eq!(t["status"], "finished", "{t}");
    let r = &t["report"];
    let count = r["total"]["count"].as_u64().unwrap();
    assert!(
        (60..=110).contains(&count),
        "~80 requests at 40/s for 2s, got {count}"
    );
    // vuser 6 exists only on the second agent, so ids are global.
    let errors = r["total"]["errors"].as_u64().unwrap();
    assert!(errors > 0 && errors < count, "{errors}/{count}");
    let samples = r["error_samples"].as_array().unwrap();
    assert!(!samples.is_empty());
    assert!(
        !r.to_string().contains("sekret-xyz"),
        "secret leaked into report"
    );
    let first_id = t["id"].as_str().unwrap().to_string();

    // Auto-stop: every request fails, the error-rate target breaks, the test stops.
    let mut v: serde_json::Value = serde_json::from_str(&config(2, "1m")).unwrap();
    v["config"]["script_path"] = serde_json::json!("ci/data.lua");
    v["config"]["ignore_too_many_errors"] = serde_json::json!(true);
    v["config"]["slo"] = serde_json::json!({"max_error_rate_pct": 1.0, "max_p95_ms": null,
        "min_tps": null, "abort_on_breach": true, "abort_window_secs": 3});
    v["config"]["env"] =
        serde_json::json!([{"name": "BASE", "value": format!("{}/x?status=500&", target.url())}]);
    let t = json(&c, "POST", format!("{base}/api/tests"), Some(v.to_string())).await;
    let t = wait_done(&c, &base, t["id"].as_str().unwrap()).await;
    assert_eq!(t["status"], "stopped", "{t}");
    assert_eq!(t["report"]["end_reason"], "slo_breach", "{t}");
    assert!(t["report"]["abort_reason"]
        .as_str()
        .unwrap()
        .contains("error rate"));
    assert!(t["report"]["duration_secs"].as_f64().unwrap() < 20.0);

    // Baseline: one per script; list filtered by script.
    json(
        &c,
        "PUT",
        format!("{base}/api/tests/{first_id}/baseline"),
        Some(serde_json::json!({"baseline": true}).to_string()),
    )
    .await;
    let page = json(
        &c,
        "GET",
        format!("{base}/api/tests?script=ci/data.lua&filter=done"),
        None,
    )
    .await;
    let items = page["items"].as_array().unwrap();
    assert_eq!(items.len(), 2, "{page}");
    assert_eq!(items.iter().filter(|i| i["baseline"] == true).count(), 1);

    // Agents are free again.
    let agents = json(&c, "GET", format!("{base}/api/agents"), None).await;
    for a in agents.as_array().unwrap() {
        assert_eq!(a["state"], "ready");
    }
}

/// What the guided tutorial does: a small test against the controller's practice API,
/// with an agent that only knows the controller address.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn practice_server_works_from_an_agent() {
    let base = start_controller().await;
    tokio::spawn(run_agent(AgentConfig {
        controller: base.clone(),
        name: "a1".into(),
        region: "default".into(),
        allow_discovery: false,
        key: Some("test-key".into()),
        key_file: None,
    }));
    let c = reqwest::Client::new();
    for _ in 0..100 {
        let a = json(&c, "GET", format!("{base}/api/agents"), None).await;
        if a.as_array().unwrap().len() == 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let script = "function run(vu)\n  local r = http.get(env.SGRINDER_PRACTICE_URL .. \"/products\", { name = \"products\" })\n  check(r.status == 200, \"ok\")\n  sleep(0.1)\nend\n";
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
    let t = json(
        &c,
        "POST",
        format!("{base}/api/tests"),
        Some(config(1, "1s")),
    )
    .await;
    let t = wait_done(&c, &base, t["id"].as_str().unwrap()).await;
    assert_eq!(t["status"], "finished", "{t}");
    let r = &t["report"];
    assert!(r["total"]["count"].as_u64().unwrap() > 5, "{r}");
    assert_eq!(r["total"]["errors"].as_u64().unwrap(), 0, "{r}");
    assert!(r["total"]["mean_ms"].as_f64().unwrap() >= 20.0, "{r}");
}

async fn call(
    c: &reqwest::Client,
    method: &str,
    url: String,
    body: serde_json::Value,
) -> (u16, serde_json::Value) {
    let r = c
        .request(method.parse().unwrap(), url)
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .unwrap();
    let status = r.status().as_u16();
    let text = r.text().await.unwrap();
    (status, serde_json::from_str(&text).unwrap_or_default())
}

async fn wait_check(c: &reqwest::Client, base: &str, id: &str) -> serde_json::Value {
    for _ in 0..200 {
        let v = json(c, "GET", format!("{base}/api/security/{id}"), None).await;
        if v["status"] != "running" {
            return v;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("security check did not finish");
}

/// A check stands on its own: it needs no load test, never runs beside one, and gives way
/// to one that starts.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn security_check_stands_alone_and_gives_way() {
    let target = sgrinder_engine::target::start("127.0.0.1:0".parse().unwrap())
        .await
        .unwrap();
    let base = start_controller().await;
    let c = reqwest::Client::new();
    let security = format!("{base}/api/security");
    let ask = serde_json::json!({ "address": target.url(), "confirmed": true });
    // No agent yet: said at once, and nothing lands in the history.
    let (status, v) = call(&c, "POST", security.clone(), ask.clone()).await;
    assert_eq!(status, 409, "{v}");

    tokio::spawn(run_agent(AgentConfig {
        controller: base.clone(),
        name: "a1".into(),
        region: "default".into(),
        allow_discovery: true,
        key: Some("test-key".into()),
        key_file: None,
    }));
    let options = format!("{security}/options");
    for _ in 0..100 {
        let o = json(&c, "GET", options.clone(), None).await;
        if o["agents"].as_array().unwrap().len() == 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }

    // Without any load test. Only with the confirmation, and only a web address.
    let mut no = ask.clone();
    no["confirmed"] = false.into();
    assert_eq!(call(&c, "POST", security.clone(), no).await.0, 400);
    let ftp = serde_json::json!({ "address": "ftp://a.test", "confirmed": true });
    assert_eq!(call(&c, "POST", security.clone(), ftp).await.0, 400);
    let (status, v) = call(&c, "POST", security.clone(), ask.clone()).await;
    assert_eq!((status, &v["status"]), (200, &"running".into()));
    assert_eq!(
        call(&c, "POST", security.clone(), ask.clone()).await.0,
        409,
        "one at a time"
    );
    let first = v["id"].as_str().unwrap().to_string();
    let v = wait_check(&c, &base, &first).await;
    assert_eq!(v["status"], "done", "{v}");
    assert_eq!(v["site"]["origin"], target.url());
    assert_eq!(v["agent"], "a1");
    let r = &v["result"];
    assert_eq!(r["place"], "same_computer");
    assert_eq!(r["checked"]["doors"], false);
    let ids: Vec<&str> = r["findings"]
        .as_array()
        .unwrap()
        .iter()
        .map(|h| h["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["plain_http", "missing_headers"]);

    // A check that runs when a load test starts ends, and none starts during the test.
    let script = format!(
        "function run(vu)\n  http.get(\"{}/?delay_ms=20\")\nend\n",
        target.url()
    );
    let body = serde_json::json!({"path": "ci/test.lua", "content": script, "message": "ci"});
    json(
        &c,
        "PUT",
        format!("{base}/api/scripts/file"),
        Some(body.to_string()),
    )
    .await;
    // A name that takes a moment: nothing answers on this pinned address.
    let slow = serde_json::json!({ "address": "http://slow.test:81", "ip": "10.255.255.1", "confirmed": true });
    let (_, v) = call(&c, "POST", security.clone(), slow).await;
    let second = v["id"].as_str().unwrap().to_string();
    let plain: serde_json::Value = serde_json::from_str(&config(1, "1s")).unwrap();
    let (_, t) = call(&c, "POST", format!("{base}/api/tests"), plain).await;
    let id = t["id"].as_str().unwrap().to_string();
    assert_eq!(
        call(&c, "POST", security.clone(), ask.clone()).await.0,
        409,
        "not during a load test"
    );
    let v = wait_check(&c, &base, &second).await;
    assert_eq!(v["status"], "failed");
    assert!(
        v["error"].as_str().unwrap().starts_with("Stopped so that"),
        "{v}"
    );
    let t = wait_done(&c, &base, &id).await;
    assert_eq!(t["status"], "finished", "{t}");

    // The tested server is offered for a check, which nobody started.
    let o = json(&c, "GET", format!("{options}?test={id}"), None).await;
    assert_eq!(o["servers"][0]["address"], target.url(), "{o}");
    let list = json(&c, "GET", security.clone(), None).await;
    let ids: Vec<&str> = list
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, [second.as_str(), first.as_str()]);
    assert_eq!(list[1]["found"], 2);

    let gone = format!("{security}/{first}");
    assert_eq!(
        call(&c, "DELETE", gone.clone(), serde_json::Value::Null)
            .await
            .0,
        204
    );
    assert_eq!(call(&c, "GET", gone, serde_json::Value::Null).await.0, 404);
}

/// Every agent looks for itself, and a load test that starts ends the check but keeps
/// what was seen.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn connection_check_sees_from_each_agent_and_gives_way() {
    let target = sgrinder_engine::target::start("127.0.0.1:0".parse().unwrap())
        .await
        .unwrap();
    let base = start_controller().await;
    let c = reqwest::Client::new();
    let connection = format!("{base}/api/connection");
    let ask = serde_json::json!({ "address": target.url(), "expect": "\"ok\":true" });
    let (status, v) = call(&c, "POST", connection.clone(), ask.clone()).await;
    assert_eq!(status, 409, "no agent yet: {v}");

    for name in ["a1", "a2"] {
        tokio::spawn(run_agent(AgentConfig {
            controller: base.clone(),
            name: name.into(),
            region: "default".into(),
            // Refuses scans, but this is none.
            allow_discovery: false,
            key: Some("test-key".into()),
            key_file: None,
        }));
    }
    for _ in 0..100 {
        let o = json(&c, "GET", format!("{connection}/options"), None).await;
        if o["agents"].as_array().unwrap().len() == 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }

    let wait = async |id: &str, ready: &dyn Fn(&serde_json::Value) -> bool| {
        for _ in 0..300 {
            let v = json(&c, "GET", format!("{connection}/{id}"), None).await;
            if ready(&v) {
                return v;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("the check did not get there");
    };
    let (status, v) = call(&c, "POST", connection.clone(), ask.clone()).await;
    assert_eq!(status, 200, "{v}");
    let first = v["id"].as_str().unwrap().to_string();
    let (status, _) = call(&c, "POST", connection.clone(), ask.clone()).await;
    assert_eq!(status, 409, "one at a time");
    let v = wait(&first, &|v| v["status"] != "running").await;
    assert_eq!(v["views"].as_array().unwrap().len(), 2);
    for view in v["views"].as_array().unwrap() {
        assert_eq!(view["verdict"], "good", "{view}");
        assert_eq!(view["path"]["stages"][4]["code"], "text_found");
        assert_eq!(view["path"]["seen"]["keeps_open"], true);
        assert_eq!(view["steady"]["tries"], 20);
        assert_eq!(view["steady"]["failed"], 0);
    }

    // A long one, ended by a load test.
    let long = serde_json::json!({ "address": target.url(), "tries": 300 });
    let (_, v) = call(&c, "POST", connection.clone(), long).await;
    let second = v["id"].as_str().unwrap().to_string();
    wait(&second, &|v| !v["views"][0]["steady"].is_null()).await;
    let script = format!("function run(vu)\n  http.get(\"{}/\")\nend\n", target.url());
    let body = serde_json::json!({"path": "ci/test.lua", "content": script, "message": "ci"});
    let file = format!("{base}/api/scripts/file");
    json(&c, "PUT", file, Some(body.to_string())).await;
    let plain: serde_json::Value = serde_json::from_str(&config(1, "1s")).unwrap();
    let (_, t) = call(&c, "POST", format!("{base}/api/tests"), plain).await;
    let v = wait(&second, &|v| v["status"] != "running").await;
    assert_eq!(v["status"], "done");
    let why = v["views"][0]["error"].as_str().unwrap();
    assert!(why.starts_with("Stopped so that"), "{why}");
    assert_eq!(v["views"][0]["verdict"], "good");
    let t = wait_done(&c, &base, t["id"].as_str().unwrap()).await;
    assert_eq!(t["status"], "finished", "{t}");

    let list = json(&c, "GET", connection.clone(), None).await;
    assert_eq!(list[1]["id"], first.as_str());
    assert_eq!(list[1]["agents_differ"], false);
}
