//! End-to-end engine tests against the built-in target server. These cover the
//! failure modes that make load tests unreliable: server errors, unreachable hosts,
//! script bugs, hung requests, runaway scripts, and early interruption.

use sgrinder_engine::runner::CancelToken;
use sgrinder_engine::{run, target, Options, Report, RunConfig};
use std::time::{Duration, Instant};

fn opts(vusers: u64, secs: f64) -> Options {
    Options {
        vusers,
        duration: Duration::from_secs_f64(secs),
        graceful_stop: Duration::from_secs(1),
        ..Default::default()
    }
}

async fn go(src: String, o: Options) -> Report {
    run(
        RunConfig {
            source: src,
            chunk_name: "test".into(),
            options: o,
            ..Default::default()
        },
        CancelToken::new(),
        |_| {},
    )
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn successful_requests_and_checks() {
    let srv = target::start("127.0.0.1:0".parse().unwrap()).await.unwrap();
    let src = format!(
        r#"function run(vu)
             local r = http.get("{u}/", {{ name = "home" }})
             check(r.status == 200, "is 200")
             local p = http.post("{u}/", json.encode({{ id = vu.id }}))
             check(json.decode(p.body).id == vu.id, "echo")
           end"#,
        u = srv.url()
    );
    let r = go(src, opts(10, 1.5)).await;
    assert!(r.total.count > 100, "too few requests: {}", r.total.count);
    assert_eq!(r.total.errors, 0);
    assert_eq!(r.requests["home"].count * 2, r.total.count);
    assert_eq!(r.checks["is 200"].fails, 0);
    assert_eq!(r.checks["echo"].fails, 0);
    assert!(r.script_errors.is_empty(), "{:?}", r.script_errors);
    assert!(!r.hard_stopped);
    assert_eq!(r.end_reason, "duration");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn http_errors_are_counted() {
    let srv = target::start("127.0.0.1:0".parse().unwrap()).await.unwrap();
    let src = format!(
        r#"function run() http.get("{}/?status=503", {{ name = "bad" }}) end"#,
        srv.url()
    );
    let r = go(src, opts(2, 0.5)).await;
    let bad = &r.requests["bad"];
    assert!(bad.count > 0);
    assert_eq!(bad.errors, bad.count);
    assert_eq!(bad.error_kinds["HTTP 503"], bad.count);
    assert_eq!(bad.statuses[&503], bad.count);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn unreachable_host_does_not_crash() {
    // Bind then drop to get a port nobody listens on.
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let src = format!(
        r#"function run()
             local r = http.get("http://127.0.0.1:{port}/", {{ name = "down" }})
             check(r.error ~= nil and r.status == 0, "error reported")
             sleep(0.01)
           end"#
    );
    let r = go(src, opts(2, 0.5)).await;
    let d = &r.requests["down"];
    assert!(d.count > 0);
    assert_eq!(d.error_kinds["connection failed"], d.count);
    assert_eq!(r.checks["error reported"].fails, 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn script_errors_are_reported_and_test_continues() {
    let src = r#"function run(vu)
                   sleep(0.01)
                   if vu.iteration % 2 == 0 then error("boom") end
                 end"#;
    let r = go(src.into(), opts(2, 0.5)).await;
    let (msg, n) = r.script_errors.iter().next().expect("error recorded");
    assert!(msg.contains("boom"), "{msg}");
    assert!(*n > 2);
    assert!(r.iterations > *n);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn hung_requests_are_cut_off() {
    let srv = target::start("127.0.0.1:0".parse().unwrap()).await.unwrap();
    let src = format!(
        r#"function run() http.get("{}/?delay_ms=60000") end"#,
        srv.url()
    );
    let t = Instant::now();
    let r = go(src, opts(5, 0.5)).await;
    assert!(
        t.elapsed() < Duration::from_secs(5),
        "took {:?}",
        t.elapsed()
    );
    assert!(r.hard_stopped);
    assert_eq!(r.total.error_kinds["no response"], 5);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn runaway_script_is_interrupted() {
    let src = r#"function run() local x = 0 while true do x = x + 1 end end"#;
    let t = Instant::now();
    let r = go(src.into(), opts(1, 0.5)).await;
    assert!(
        t.elapsed() < Duration::from_secs(6),
        "took {:?}",
        t.elapsed()
    );
    assert!(r.hard_stopped);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn iteration_limit_ends_test() {
    let src = r#"function run() check(true, "ran") end"#;
    let o = Options {
        vusers: 3,
        duration: Duration::ZERO,
        iterations: Some(4),
        ..Default::default()
    };
    let r = go(src.into(), o).await;
    assert_eq!(r.iterations, 12);
    assert_eq!(r.checks["ran"].passes, 12);
    assert_eq!(r.end_reason, "iterations");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn interrupt_stops_early() {
    let token = CancelToken::new();
    let t2 = token.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(300)).await;
        t2.cancel();
    });
    let t = Instant::now();
    let r = run(
        RunConfig {
            source: "function run() sleep(0.01) end".into(),
            chunk_name: "t".into(),
            options: opts(4, 60.0),
            ..Default::default()
        },
        token,
        |_| {},
    )
    .await
    .unwrap();
    assert!(t.elapsed() < Duration::from_secs(3));
    assert_eq!(r.end_reason, "interrupted");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn broken_script_fails_before_load_starts() {
    let res = run(
        RunConfig {
            source: "function run( end".into(),
            chunk_name: "t".into(),
            options: opts(1, 1.0),
            ..Default::default()
        },
        CancelToken::new(),
        |_| {},
    )
    .await;
    assert!(res.unwrap_err().to_string().contains("failed to load"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn dynamic_urls_do_not_explode_names() {
    let srv = target::start("127.0.0.1:0".parse().unwrap()).await.unwrap();
    let src = format!(
        r#"function run(vu) http.get("{}/item/" .. vu.iteration .. "-" .. vu.id) end"#,
        srv.url()
    );
    let r = go(
        src,
        Options {
            vusers: 4,
            duration: Duration::ZERO,
            iterations: Some(300),
            ..Default::default()
        },
    )
    .await;
    assert!(r.requests.len() <= sgrinder_engine::stats::MAX_NAMES + 1);
    assert_eq!(r.total.count, 1200);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn failing_init_aborts_the_test() {
    let src = r#"function init(vu) error("login failed") end
                 function run() end"#;
    let mut o = opts(20, 30.0);
    o.ramp_up = Duration::from_secs(2);
    let t = Instant::now();
    let r = go(src.to_string(), o).await;
    assert_eq!(r.end_reason, "init_failed");
    // The first five vusers start within 0.5 s of a 2 s ramp-up.
    assert!(t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());
    assert_eq!(r.total.count, 0);
    assert!(r.script_errors.keys().any(|k| k.contains("login failed")));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn some_init_failures_do_not_abort() {
    // Even-numbered vusers fail; vuser 1 succeeds, so the test keeps running.
    // Vusers start one by one: if all ten started at once, the five failures could
    // finish before any success, and that rightly ends the test as init_failed.
    let src = r#"function init(vu) if vu.id % 2 == 0 then error("flaky") end end
                 function run() sleep(0.01) end"#;
    let mut o = opts(10, 1.0);
    o.ramp_up = Duration::from_millis(500);
    let r = go(src.to_string(), o).await;
    assert_eq!(r.end_reason, "duration");
    assert!(r.iterations > 0);
    assert_eq!(
        r.script_errors.values().sum::<u64>(),
        5,
        "{:?}",
        r.script_errors
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn failing_init_with_few_vusers_reports_init_failed() {
    // With fewer vusers than the fail-fast count, every vuser fails and finishes, which
    // races with the abort. The reason must still be init_failed, every time.
    for _ in 0..20 {
        let src = r#"function init(vu) error("login failed") end
                     function run() end"#;
        let r = go(src.to_string(), opts(3, 30.0)).await;
        assert_eq!(r.end_reason, "init_failed");
    }
}

// ── arrival rate, data files, env, error samples ─────────────────────

async fn go_env(src: String, o: Options, env: sgrinder_engine::script::ScriptEnv) -> Report {
    run(
        RunConfig {
            source: src,
            chunk_name: "test".into(),
            options: o,
            script_env: env,
            vu_id_offset: 0,
        },
        CancelToken::new(),
        |_| {},
    )
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn arrival_rate_holds_rate_even_when_server_is_slow() {
    let srv = target::start("127.0.0.1:0".parse().unwrap()).await.unwrap();
    // Each request takes 200 ms; 50 vusers can sustain 250/s, we ask for 100/s.
    let src = format!(
        r#"function run() http.get("{}/?delay_ms=200") end"#,
        srv.url()
    );
    let mut o = opts(50, 3.0);
    o.rate = Some(100.0);
    let r = go(src, o).await;
    let n = r.iterations as f64;
    assert!(
        (270.0..=330.0).contains(&n),
        "expected ~300 iterations, got {n}"
    );
    assert_eq!(r.dropped_iterations, 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn arrival_rate_counts_dropped_iterations_instead_of_waiting() {
    let srv = target::start("127.0.0.1:0".parse().unwrap()).await.unwrap();
    // 5 vusers × (1 / 0.5 s) = 10/s capacity, asked for 50/s.
    let src = format!(
        r#"function run() http.get("{}/?delay_ms=500") end"#,
        srv.url()
    );
    let mut o = opts(5, 2.0);
    o.rate = Some(50.0);
    let r = go(src, o).await;
    assert!(
        r.dropped_iterations >= 60,
        "dropped {}",
        r.dropped_iterations
    );
    // Latency stays the server's latency: nothing waited in a queue.
    assert!(r.total.p99_ms < 700.0, "p99 {}", r.total.p99_ms);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn csv_env_and_error_samples() {
    let srv = target::start("127.0.0.1:0".parse().unwrap()).await.unwrap();
    let mut env = sgrinder_engine::script::ScriptEnv::default();
    env.env.insert("BASE".into(), srv.url());
    env.env.insert("TOKEN".into(), "sekret-123".into());
    env.secrets.push("sekret-123".into());
    env.files.insert(
        "users.csv".into(),
        "id,name\n1,\"Kim, A\"\n2,Lee\n3,Park\n".into(),
    );
    env.partition = (0, 1);
    let src = r#"
        local users = data.csv("users.csv")
        function run(vu)
          local u = users:for_vu(vu)
          check(users:len() == 3 and #users == 3, "len")
          check(u.name ~= nil, "row")
          check(users:get(1).name == "Kim, A", "quoted")
          local n = users:next()
          check(n.id ~= nil, "next")
          local r = http.get(env.BASE .. "/?status=500&token=" .. env.TOKEN,
            { name = "bad", headers = { Authorization = "Bearer " .. env.TOKEN } })
          check(r.status == 200, "is 200", r)
        end"#
        .to_string();
    let mut o = opts(2, 0.0);
    o.iterations = Some(3);
    let r = go_env(src, o, env).await;
    assert!(r.script_errors.is_empty(), "{:?}", r.script_errors);
    for c in ["len", "row", "quoted", "next"] {
        assert_eq!(r.checks[c].fails, 0, "{c}");
    }
    assert_eq!(r.checks["is 200"].fails, 6);
    let http = r
        .error_samples
        .iter()
        .filter(|s| s.error == "HTTP 500")
        .count();
    let chk = r
        .error_samples
        .iter()
        .filter(|s| s.error == "check: is 200")
        .count();
    assert_eq!(http, 5, "5 samples per kind");
    assert_eq!(chk, 5);
    let s = r
        .error_samples
        .iter()
        .find(|s| s.error == "HTTP 500")
        .unwrap();
    assert_eq!(s.status, 500);
    assert!(!s.url.contains("sekret"), "{}", s.url);
    let auth = s
        .request_headers
        .iter()
        .find(|(k, _)| k == "Authorization")
        .unwrap();
    assert!(!auth.1.contains("sekret"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn missing_data_file_is_a_clear_error() {
    let src = r#"local d = data.csv("nope.csv") function run() end"#.to_string();
    let res = run(
        RunConfig {
            source: src,
            chunk_name: "t".into(),
            options: opts(1, 1.0),
            ..Default::default()
        },
        CancelToken::new(),
        |_| {},
    )
    .await;
    let e = format!("{:#}", res.expect_err("should fail"));
    assert!(e.contains("nope.csv"), "{e}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn response_headers_table() {
    let srv = target::start("127.0.0.1:0".parse().unwrap()).await.unwrap();
    let src = format!(
        r#"function run(vu)
             local r = http.get("{u}/", {{ name = "h" }})
             local h = r.headers
             check(type(h) == "table", "is table")
             check(rawequal(h, r.headers), "same table on second access")
             check(h["content-type"] ~= nil, "content-type present")
             local n = 0
             for k, v in pairs(h) do n = n + 1 end
             check(n > 0, "iterable")
             r.headers = {{ x = "1" }}
             check(r.headers.x == "1", "assignable")
             local untouched = http.get("{u}/", {{ name = "h" }})
             check(untouched.status == 200 and untouched.body ~= nil, "fields without headers")
           end"#,
        u = srv.url()
    );
    let r = go(src, opts(2, 0.5)).await;
    assert!(r.script_errors.is_empty(), "{:?}", r.script_errors);
    for (name, c) in &r.checks {
        assert!(c.passes > 0 && c.fails == 0, "check {name}: {c:?}");
    }
}

/// A script that never waits must not keep the only worker thread to itself: the test has
/// to end on time, and without cutting anything off.
#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn script_without_waits_ends_on_time() {
    let src = r#"function run() check(true, "ran") end"#;
    let t = Instant::now();
    let r = go(src.into(), opts(5, 0.5)).await;
    assert!(
        t.elapsed() < Duration::from_secs(2),
        "took {:?}",
        t.elapsed()
    );
    assert!(!r.hard_stopped);
    assert_eq!(r.checks["ran"].passes, r.iterations);
}
