//! What the report says must match what the server saw: requests without a response,
//! time to first byte, pinned hosts, `param`, and stepped ramp-ups. The server here is
//! a raw socket, so it can stay silent or send headers and body apart.

use sgrinder_engine::options::StepRamp;
use sgrinder_engine::runner::CancelToken;
use sgrinder_engine::script::ScriptEnv;
use sgrinder_engine::{run, Options, Report, RunConfig};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// Paths: `/hang` never answers, `/slow-body` sends headers at once and the body 200 ms
/// later, anything else answers at once. Returns the port and the `Host` headers seen.
async fn server() -> (u16, Arc<Mutex<Vec<String>>>) {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let hosts = Arc::new(Mutex::new(Vec::new()));
    let seen = hosts.clone();
    tokio::spawn(async move {
        while let Ok((mut s, _)) = l.accept().await {
            let seen = seen.clone();
            tokio::spawn(async move {
                let mut buf = Vec::new();
                loop {
                    while !buf.ends_with(b"\r\n\r\n") {
                        match s.read_u8().await {
                            Ok(b) => buf.push(b),
                            Err(_) => return,
                        }
                    }
                    let head = String::from_utf8_lossy(&buf).to_string();
                    buf.clear();
                    for l in head.lines() {
                        if let Some(h) = l.to_ascii_lowercase().strip_prefix("host: ") {
                            seen.lock().unwrap().push(h.to_string());
                        }
                    }
                    if head.starts_with("GET /hang") {
                        tokio::time::sleep(Duration::from_secs(600)).await;
                    }
                    let _ = s
                        .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n")
                        .await;
                    if head.starts_with("GET /slow-body") {
                        tokio::time::sleep(Duration::from_millis(200)).await;
                    }
                    if s.write_all(b"ok").await.is_err() {
                        return;
                    }
                }
            });
        }
    });
    (port, hosts)
}

async fn go(src: String, options: Options, script_env: ScriptEnv) -> Report {
    run(
        RunConfig {
            source: src,
            chunk_name: "test".into(),
            options,
            script_env,
            ..Default::default()
        },
        CancelToken::new(),
        |_| {},
    )
    .await
    .unwrap()
}

fn opts(vusers: u64, secs: f64, graceful: f64) -> Options {
    Options {
        vusers,
        duration: Duration::from_secs_f64(secs),
        graceful_stop: Duration::from_secs_f64(graceful),
        ..Default::default()
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn requests_without_a_response_are_errors() {
    let (port, _) = server().await;
    // Vuser 1 hangs, the others are fine: the report must not look healthy.
    let src = format!(
        r#"function run(vu)
             if vu.id == 1 then http.get("http://127.0.0.1:{port}/hang", {{ name = "hang" }}) end
             http.get("http://127.0.0.1:{port}/", {{ name = "ok" }})
             sleep(0.02)
           end"#
    );
    let r = go(src, opts(3, 0.5, 1.0), ScriptEnv::default()).await;
    let h = &r.requests["hang"];
    assert_eq!((h.count, h.errors), (1, 1));
    assert_eq!(h.error_kinds["no response"], 1);
    // It waited for the whole test and the graceful stop.
    assert!((1400.0..2500.0).contains(&h.max_ms), "{}", h.max_ms);
    assert_eq!(r.requests["ok"].errors, 0);
    assert_eq!(r.total.errors, 1);
    assert_eq!(r.unfinished_requests, 0);
    // The wait is in the breakdown too, in the phase where the request was stuck.
    let p = h.phases.as_ref().unwrap();
    assert!((p.slowest.phase_ms[3] - h.max_ms).abs() < 5.0, "{p:?}");
    let s = &r.error_samples[0];
    assert_eq!((s.name.as_str(), s.status), ("hang", 0));
    assert!(s.detail.contains("still waiting"), "{}", s.detail);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_short_wait_is_unfinished_not_failed() {
    let (port, _) = server().await;
    let src = format!(r#"function run() http.get("http://127.0.0.1:{port}/hang") end"#);
    // No graceful stop: every request in flight is cut at once, healthy or not.
    let r = go(src, opts(4, 0.4, 0.0), ScriptEnv::default()).await;
    assert_eq!(r.total.count, 0);
    assert_eq!(r.unfinished_requests, 4);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn first_byte_is_measured_apart_from_the_body() {
    let (port, _) = server().await;
    let src = format!(r#"function run() http.get("http://127.0.0.1:{port}/slow-body") end"#);
    let r = go(src, opts(1, 0.7, 1.0), ScriptEnv::default()).await;
    assert!(r.total.mean_ms >= 200.0, "{}", r.total.mean_ms);
    assert!(
        r.total.mttfb_ms > 0.0 && r.total.mttfb_ms < 100.0,
        "{}",
        r.total.mttfb_ms
    );
    let p = r.total.phases.unwrap();
    assert!(p.phases[3].p99_ms < 100.0, "{p:?}");
    assert!((190.0..260.0).contains(&p.phases[4].p50_ms), "{p:?}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn phases_belong_to_the_requests_that_had_them() {
    let (port, _) = server().await;
    let src = format!(
        r#"function run(vu)
             http.get("http://127.0.0.1:{port}/", {{ name = "address" }})
             http.get("http://localhost:{port}/", {{ name = "name" }})
             http.get("http://nobody.invalid:{port}/", {{ name = "unknown" }})
             sleep(0.02)
           end"#
    );
    let r = go(src, opts(3, 0.5, 1.0), ScriptEnv::default()).await;
    let of = |name: &str| r.requests[name].phases.clone().unwrap();
    let counts = |name: &str| of(name).phases.iter().map(|p| p.count).collect::<Vec<_>>();
    let n = r.requests["address"].count;
    assert!(n > 10);
    // One connection for each vuser, reused afterwards. An address needs no lookup, and
    // plain HTTP no TLS.
    assert_eq!(counts("address"), [0, 3, 0, n, n]);
    assert_eq!(counts("name"), [3, 3, 0, n, n]);
    assert_eq!((of("name").connects, of("name").all.requests), (3, n));
    // A failed lookup spends all its time in DNS and never connects.
    let u = r.requests["unknown"].count;
    assert_eq!(counts("unknown"), [u, 0, 0, 0, 0]);
    for (name, s) in r.requests.iter().chain([(&"total".to_string(), &r.total)]) {
        let p = s.phases.as_ref().unwrap();
        for g in [&p.all, &p.slowest] {
            let sum: f64 = g.phase_ms.iter().sum();
            assert!((sum - g.mean_ms).abs() < 1e-6, "{name}: {g:?}");
        }
        assert!(
            (p.all.mean_ms - s.mean_ms).abs() < s.mean_ms * 0.01 + 0.002,
            "{name}"
        );
        assert!(p.slowest.requests * 100 >= s.count, "{name}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn pinned_host_gets_the_load_and_param_is_readable() {
    let (port, hosts) = server().await;
    // `.invalid` never resolves, so only the pin can make this work.
    let src = format!(
        r#"function run()
             local r = http.get("http://Shop.invalid:{port}/", {{ name = "p" }})
             check(r.status == 200, "reached")
             check(param == "abc", "param")
             sleep(0.05)
           end"#
    );
    let env = ScriptEnv {
        param: "abc".into(),
        hosts: vec![("shop.invalid".into(), "127.0.0.1".parse().unwrap())],
        ..Default::default()
    };
    let r = go(src, opts(1, 0.4, 1.0), env).await;
    assert!(r.total.count > 0);
    assert_eq!(r.total.errors, 0, "{:?}", r.total.error_kinds);
    assert_eq!(r.checks["reached"].fails + r.checks["param"].fails, 0);
    let hosts = hosts.lock().unwrap();
    assert!(hosts.iter().all(|h| *h == format!("shop.invalid:{port}")));
    assert_eq!(hosts.len() as u64, r.total.count);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn stepped_ramp_up_starts_vusers_in_steps() {
    let steps = StepRamp {
        initial: 2,
        step: 3,
        delay_secs: 0.0,
        interval_secs: 1.5,
    };
    let at: Vec<f64> = (0..8).map(|i| steps.offset(i).as_secs_f64()).collect();
    assert_eq!(at, [0.0, 0.0, 1.5, 1.5, 1.5, 3.0, 3.0, 3.0]);

    let o = Options {
        ramp_up: Duration::from_millis(1500),
        steps: Some(steps),
        ..opts(5, 2.6, 1.0)
    };
    let src = "function run() sleep(0.05) end".to_string();
    let r = go(src, o, ScriptEnv::default()).await;
    // Ticks at 1 s and 2 s: before and after the step at 1.5 s.
    assert_eq!(r.timeline[0].active_vusers, 2);
    assert_eq!(r.timeline[1].active_vusers, 5);
}
