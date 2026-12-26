//! What must hold when something goes wrong: unknown agents, other web sites, scripts
//! that never return, agents that die or freeze, restarts, and automatic stops.

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use sgrinder_controller::agent::{run_agent, AgentConfig};
use sgrinder_controller::now_ms;
use sgrinder_controller::server::{build, ServeConfig};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tokio_tungstenite::tungstenite::Message;

const KEY: &str = "test-key";

struct Ctl {
    base: String,
    http: reqwest::Client,
}

impl Ctl {
    async fn start(cfg: ServeConfig) -> Self {
        let (router, _app) = build(&cfg).unwrap();
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        let svc = router.into_make_service_with_connect_info::<SocketAddr>();
        tokio::spawn(async move { axum::serve(l, svc).await.unwrap() });
        Self {
            base,
            http: reqwest::Client::new(),
        }
    }

    async fn call(&self, method: &str, path: &str, body: Value) -> (u16, Value) {
        let r = self
            .http
            .request(method.parse().unwrap(), format!("{}{path}", self.base))
            .header("content-type", "application/json")
            .body(body.to_string())
            .send()
            .await
            .unwrap();
        let status = r.status().as_u16();
        let text = r.text().await.unwrap();
        (status, serde_json::from_str(&text).unwrap_or(Value::Null))
    }

    async fn get(&self, path: &str) -> Value {
        self.call("GET", path, Value::Null).await.1
    }

    async fn save(&self, script: &str) {
        let b = json!({"path": "t.lua", "content": script, "message": ""});
        assert_eq!(self.call("PUT", "/api/scripts/file", b).await.0, 200);
    }

    /// Creates a test and returns its id.
    async fn create(&self, body: Value) -> String {
        let (status, t) = self.call("POST", "/api/tests", body).await;
        assert_eq!(status, 200, "{t}");
        t["id"].as_str().unwrap().to_string()
    }

    async fn done(&self, id: &str) -> Value {
        for _ in 0..400 {
            let t = self.get(&format!("/api/tests/{id}")).await;
            if ["finished", "stopped", "failed", "canceled"]
                .contains(&t["status"].as_str().unwrap_or(""))
            {
                return t;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("the test did not end");
    }

    fn agent(&self, name: &str) {
        tokio::spawn(run_agent(AgentConfig {
            controller: self.base.clone(),
            name: name.into(),
            region: "default".into(),
            allow_discovery: false,
            key: Some(KEY.into()),
            key_file: None,
        }));
    }

    async fn agents(&self, n: usize) -> Value {
        for _ in 0..100 {
            let a = self.get("/api/agents").await;
            let online = |a: &&Value| a["state"] != "offline";
            if a.as_array().unwrap().iter().filter(online).count() == n {
                return a;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("agents did not connect");
    }
}

fn keyed() -> ServeConfig {
    ServeConfig {
        agent_key: Some(KEY.into()),
        ..Default::default()
    }
}

fn test(agents: u64, duration: &str) -> Value {
    json!({
        "name": "t", "scheduled_at_unix_ms": null,
        "config": {
            "agents": agents, "vusers_per_agent": 3, "region": null,
            "script_path": "t.lua", "script_revision": null, "target_hosts": [],
            "threshold": "duration", "duration": duration, "iterations": null,
            "ramp_up": {"enabled": false, "initial": 0, "step": 1, "initial_sleep": "0s", "interval": "1s"},
            "sampling_interval": 1, "ignore_samples": 0, "safe_distribution": false,
            "ignore_too_many_errors": false, "param": "", "graceful_stop": "1s",
            "timeout": "5s", "insecure": false
        }
    })
}

async fn target() -> String {
    let t = sgrinder_engine::target::start("127.0.0.1:0".parse().unwrap())
        .await
        .unwrap();
    let url = t.url();
    std::mem::forget(t);
    url
}

/// An agent written by someone else: it speaks the protocol by hand.
struct RawAgent(
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
);

impl RawAgent {
    async fn connect(base: &str, name: &str, instance: &str, key: Option<&str>) -> Self {
        let url = format!("{}/api/agents/connect", base.replace("http://", "ws://"));
        let (mut ws, _) = tokio_tungstenite::connect_async(url).await.unwrap();
        let hello = json!({"type": "hello", "protocol": 2, "name": name, "region": "default",
            "version": "0", "key": key, "instance": instance});
        ws.send(Message::Text(hello.to_string().into()))
            .await
            .unwrap();
        Self(ws)
    }

    /// The next message of a type, or None if the connection ends or stays quiet.
    async fn next(&mut self, kind: &str) -> Option<Value> {
        loop {
            let m = tokio::time::timeout(Duration::from_secs(3), self.0.next())
                .await
                .ok()??
                .ok()?;
            if let Message::Text(t) = m {
                let v: Value = serde_json::from_str(&t).unwrap();
                if v["type"] == kind {
                    return Some(v);
                }
            }
        }
    }
}

fn temp_dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sgrinder-{name}-{}", now_ms()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

#[tokio::test]
async fn an_unknown_agent_gets_no_script_until_someone_approves_it() {
    let c = Ctl::start(keyed()).await;
    c.save("function run() end").await;
    let mut stranger = RawAgent::connect(&c.base, "a1", "i-1", Some("wrong")).await;
    assert_eq!(stranger.next("welcome").await.unwrap()["approved"], false);
    let id = c.create(test(1, "1s")).await;
    let t = c.done(&id).await;
    assert_eq!(t["status"], "failed");
    assert!(stranger.next("start").await.is_none());

    // Approval holds for that process when it reconnects, but not for its name.
    let (status, _) = c
        .call("PUT", "/api/agents/a1/approved", json!({"approved": true}))
        .await;
    assert_eq!(status, 204);
    drop(stranger);
    c.agents(0).await;
    let mut other = RawAgent::connect(&c.base, "a1", "i-2", None).await;
    assert_eq!(other.next("welcome").await.unwrap()["approved"], false);
    drop(other);

    let mut ours = RawAgent::connect(&c.base, "a2", "i-3", Some(KEY)).await;
    assert_eq!(ours.next("welcome").await.unwrap()["approved"], true);
    c.create(test(1, "1s")).await;
    assert!(ours.next("start").await.is_some());
}

#[tokio::test]
async fn an_approved_agent_stays_approved_when_it_reconnects() {
    let c = Ctl::start(ServeConfig {
        require_approval: true,
        ..keyed()
    })
    .await;
    let mut a = RawAgent::connect(&c.base, "a1", "i-1", Some(KEY)).await;
    assert_eq!(a.next("welcome").await.unwrap()["approved"], false);
    c.call("PUT", "/api/agents/a1/approved", json!({"approved": true}))
        .await;
    drop(a);
    c.agents(0).await;
    let mut a = RawAgent::connect(&c.base, "a1", "i-1", None).await;
    assert_eq!(a.next("welcome").await.unwrap()["approved"], true);
}

#[tokio::test]
async fn another_web_site_cannot_use_the_api() {
    let c = Ctl::start(keyed()).await;
    let get = |origin: String| {
        c.http
            .get(format!("{}/api/tests", c.base))
            .header("origin", origin)
            .send()
    };
    assert_eq!(get(c.base.clone()).await.unwrap().status(), 200);
    assert_eq!(
        get("https://evil.example".into()).await.unwrap().status(),
        403
    );
}

/// On one thread, so that anything that blocks the controller shows.
#[tokio::test]
async fn a_script_that_never_returns_does_not_block_the_controller() {
    let c = Ctl::start(keyed()).await;
    c.save("while true do end\nfunction run() end").await;
    let create = c.call("POST", "/api/tests", test(1, "1s"));
    let other = async {
        let mut slowest = Duration::ZERO;
        for _ in 0..10 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let start = Instant::now();
            c.get("/api/tests").await;
            slowest = slowest.max(start.elapsed());
        }
        slowest
    };
    let ((status, body), slowest) = tokio::join!(create, other);
    assert_eq!(status, 400, "{body}");
    assert!(slowest < Duration::from_millis(500), "{slowest:?}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_test_that_loses_an_agent_does_not_pass() {
    let c = Ctl::start(ServeConfig {
        agent_timeout: Duration::from_secs(2),
        ..keyed()
    })
    .await;
    c.agent("a1");
    c.agents(1).await;
    c.save(&format!(
        "function run() http.get(\"{}/\") sleep(0.02) end",
        target().await
    ))
    .await;
    for frozen in [false, true] {
        let mut dying = RawAgent::connect(&c.base, "b1", "i-1", Some(KEY)).await;
        dying.next("welcome").await.unwrap();
        c.agents(2).await;
        let start = Instant::now();
        let id = c.create(test(2, "3s")).await;
        dying.next("start").await.unwrap();
        // Frozen: the connection stays open, but nothing comes from it any more.
        let kept = frozen.then_some(dying);
        let t = c.done(&id).await;
        drop(kept);
        assert_eq!(t["status"], "failed", "{t}");
        assert!(t["error"].as_str().unwrap().contains("b1: "), "{t}");
        let r = &t["report"];
        assert_eq!(r["end_reason"], "agent_lost", "{r}");
        assert_eq!(r["lost_agents"], json!(["b1"]));
        // The other agent's numbers are kept, and waiting for the lost one is not
        // counted as time under load.
        assert!(r["total"]["count"].as_u64().unwrap() > 100, "{r}");
        let secs = r["duration_secs"].as_f64().unwrap();
        assert!((2.9..3.5).contains(&secs), "{secs}");
        assert!(start.elapsed() < Duration::from_secs(8));
        c.agents(1).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn average_rate_covers_only_the_time_that_was_counted() {
    let c = Ctl::start(keyed()).await;
    c.agent("a1");
    c.agent("a2");
    c.agents(2).await;
    c.save(&format!(
        "function run() http.get(\"{}/?delay_ms=10\") end",
        target().await
    ))
    .await;
    // 200 iterations per second for 5 s, with the first 2 s left out.
    let mut v = test(2, "5s");
    v["config"]["load_model"] = json!("rate");
    v["config"]["rate"] = json!(200.0);
    v["config"]["vusers_per_agent"] = json!(10);
    v["config"]["ignore_samples"] = json!(2);
    let id = c.create(v).await;
    let r = c.done(&id).await["report"].clone();
    let rps = r["rps"].as_f64().unwrap();
    assert!((190.0..210.0).contains(&rps), "{rps}");
    let counted = r["counted_secs"].as_f64().unwrap();
    assert!((2.9..3.2).contains(&counted), "{counted}");

    // A test much shorter than the sampling interval: 3 vusers x 20 requests of 10 ms.
    let mut v = test(1, "0s");
    v["config"]["threshold"] = json!("iterations");
    v["config"]["iterations"] = json!(20);
    let id = c.create(v).await;
    let r = c.done(&id).await["report"].clone();
    assert_eq!(r["total"]["count"], 60);
    let secs = r["duration_secs"].as_f64().unwrap();
    assert!((0.2..0.6).contains(&secs), "{secs}");
    let rps = r["rps"].as_f64().unwrap();
    assert!((rps - 60.0 / secs).abs() < 0.1, "{rps} in {secs} s");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn too_many_errors_is_not_reported_as_stopped_by_the_user() {
    let c = Ctl::start(keyed()).await;
    c.agent("a1");
    c.agents(1).await;
    c.save(&format!(
        "function run() http.get(\"{}/?status=500\") sleep(0.05) end",
        target().await
    ))
    .await;
    let id = c.create(test(1, "1m")).await;
    let t = c.done(&id).await;
    assert_eq!(t["status"], "stopped");
    assert_eq!(t["report"]["end_reason"], "too_many_errors");
}

#[tokio::test]
async fn scheduled_and_running_tests_survive_a_restart() {
    let dir = temp_dir("restart");
    let cfg = || ServeConfig {
        data_dir: Some(dir.clone()),
        ..keyed()
    };
    let c = Ctl::start(cfg()).await;
    c.save("function run() sleep(0.1) end").await;
    let hour = 3_600_000;
    let mut v = test(1, "1s");
    v["scheduled_at_unix_ms"] = json!(now_ms() + hour);
    let direct = c.create(v.clone()).await;
    // Saved first and scheduled later.
    v["start"] = json!(false);
    let saved = c.create(v).await;
    let at = json!({"scheduled_at_unix_ms": now_ms() + hour});
    c.call("POST", &format!("/api/tests/{saved}/start"), at)
        .await;
    let mut a = RawAgent::connect(&c.base, "a1", "i", Some(KEY)).await;
    a.next("welcome").await.unwrap();
    let running = c.create(test(1, "1m")).await;
    a.next("start").await.unwrap();

    // One more, whose time passed while the controller was down.
    let file = |id: &str| dir.join("tests").join(format!("{id}.json"));
    let copy = |from: &Path, id: &str, at: u64| {
        let mut t: Value = serde_json::from_slice(&std::fs::read(from).unwrap()).unwrap();
        t["id"] = json!(id);
        t["scheduled_at_unix_ms"] = json!(at);
        std::fs::write(file(id), t.to_string()).unwrap();
    };
    copy(&file(&direct), "missed", now_ms() - hour);

    let c = Ctl::start(cfg()).await;
    for id in [&direct, &saved] {
        let t = c.get(&format!("/api/tests/{id}")).await;
        assert_eq!(t["status"], "scheduled", "{t}");
        assert!(t["scheduled_at_unix_ms"].as_u64().unwrap() > now_ms());
    }
    for (id, why) in [
        (running.as_str(), "restarted"),
        ("missed", "scheduled time"),
    ] {
        let t = c.get(&format!("/api/tests/{id}")).await;
        assert_eq!(t["status"], "failed", "{t}");
        assert!(t["error"].as_str().unwrap().contains(why), "{t}");
    }
    // The schedule is live again: it can be canceled.
    c.call("POST", &format!("/api/tests/{direct}/stop"), Value::Null)
        .await;
    assert_eq!(c.done(&direct).await["status"], "canceled");
    std::fs::remove_dir_all(&dir).unwrap();
}

/// A schedule that comes due right after a restart waits until the agents are back.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_schedule_just_after_a_restart_still_runs() {
    let dir = temp_dir("resume");
    let cfg = || ServeConfig {
        data_dir: Some(dir.clone()),
        ..keyed()
    };
    let c = Ctl::start(cfg()).await;
    c.save("function run() sleep(0.1) end").await;
    let mut v = test(1, "1s");
    v["scheduled_at_unix_ms"] = json!(now_ms() + 3_000);
    let id = c.create(v).await;
    // The first controller keeps running, so give the second one a copy of the data.
    let dir2 = temp_dir("resume2");
    std::fs::create_dir_all(dir2.join("tests")).unwrap();
    let name = format!("tests/{id}.json");
    std::fs::copy(dir.join(&name), dir2.join(&name)).unwrap();
    let c = Ctl::start(ServeConfig {
        data_dir: Some(dir2.clone()),
        ..keyed()
    })
    .await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    c.agent("late");
    let t = c.done(&id).await;
    assert_eq!(t["status"], "finished", "{t}");
    for d in [dir, dir2] {
        std::fs::remove_dir_all(d).unwrap();
    }
}
