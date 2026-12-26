//! Exit codes of `sgrinder run`, which CI jobs rely on.

use std::process::{Command, Output};

async fn run(script: &str, args: &[&str]) -> (Output, serde_json::Value) {
    let dir = std::env::temp_dir().join(format!(
        "sgrinder-goals-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let (file, out) = (dir.join("t.lua"), dir.join("out.json"));
    std::fs::write(&file, script).unwrap();
    let mut c = Command::new(env!("CARGO_BIN_EXE_sgrinder"));
    c.arg("run").arg(&file).args(["-q", "-i", "20", "--out"]);
    c.arg(&out).args(args);
    let o = tokio::task::spawn_blocking(move || c.output().unwrap())
        .await
        .unwrap();
    let json = std::fs::read(&out)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    let _ = std::fs::remove_dir_all(&dir);
    (o, json)
}

#[tokio::test(flavor = "multi_thread")]
async fn exit_code_follows_the_goals() {
    let srv = sgrinder_engine::target::start("127.0.0.1:0".parse().unwrap())
        .await
        .unwrap();
    let get = |q: &str| format!("function run() http.get(\"{}/?{q}\") end", srv.url());

    let (o, j) = run(&get("delay_ms=5"), &["--max-p95", "2s", "--min-rps", "1"]).await;
    assert_eq!(o.status.code(), Some(0), "{o:?}");
    assert_eq!(j["passed"], true);
    assert_eq!(j["goals"].as_array().unwrap().len(), 3);
    assert_eq!(j["total"]["count"], 20, "the report itself stays in place");

    // Every request fails: no flag needed to notice.
    let (o, j) = run(&get("status=500"), &[]).await;
    assert_eq!(o.status.code(), Some(99), "{o:?}");
    assert_eq!(j["passed"], false);
    assert!(String::from_utf8_lossy(&o.stdout).contains("✗ error rate 100.00%"));

    let (o, _) = run(&get("status=500"), &["--max-error-rate", "100"]).await;
    assert_eq!(o.status.code(), Some(0), "{o:?}");
    let (o, _) = run(&get("delay_ms=20"), &["--max-p95", "10ms"]).await;
    assert_eq!(o.status.code(), Some(99), "{o:?}");

    // The requests succeed, but the script breaks after each one.
    let broken = get("").replace(") end", ") error(\"boom\") end");
    let (o, j) = run(&broken, &[]).await;
    assert_eq!(o.status.code(), Some(99), "{o:?}");
    assert_eq!(j["total"]["errors"], 0);
    assert!(String::from_utf8_lossy(&o.stdout).contains("✗ iterations with a script error 100.00%"));

    // Nothing was tested.
    let (o, _) = run("function run() error(\"boom\") end", &[]).await;
    assert_eq!(o.status.code(), Some(99), "{o:?}");
    // Could not run at all.
    let (o, _) = run("function run(", &[]).await;
    assert_eq!(o.status.code(), Some(1), "{o:?}");
}
