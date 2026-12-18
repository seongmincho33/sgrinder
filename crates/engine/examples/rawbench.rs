// Pure Rust loops without Lua: MODE=reqwest | hyper. 100 tasks, N secs.
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
#[tokio::main]
async fn main() {
    let mode = std::env::var("MODE").unwrap_or("reqwest".into());
    let secs = 10;
    let n = Arc::new(AtomicU64::new(0));
    let end = Instant::now() + Duration::from_secs(secs);
    let client = reqwest::Client::builder().tcp_nodelay(true).pool_max_idle_per_host(100000).build().unwrap();
    let mut hs = vec![];
    let tasks: usize = std::env::var("TASKS").ok().and_then(|v| v.parse().ok()).unwrap_or(100);
    let think: u64 = std::env::var("THINK_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
    for _ in 0..tasks {
        let n = n.clone(); let client = client.clone(); let mode = mode.clone();
        hs.push(tokio::spawn(async move {
            if mode == "hyper" {
                use http_body_util::{BodyExt, Empty};
                let stream = tokio::net::TcpStream::connect("127.0.0.1:8080").await.unwrap();
                stream.set_nodelay(true).unwrap();
                let (mut s, conn) = hyper::client::conn::http1::handshake::<_, Empty<bytes::Bytes>>(hyper_util::rt::TokioIo::new(stream)).await.unwrap();
                tokio::spawn(conn);
                while Instant::now() < end {
                    let req = hyper::Request::get("/").header("host", "127.0.0.1:8080").body(Empty::new()).unwrap();
                    let r = s.send_request(req).await.unwrap();
                    let _b = r.into_body().collect().await.unwrap().to_bytes();
                    n.fetch_add(1, Ordering::Relaxed);
                }
            } else {
                while Instant::now() < end {
                    let r = client.get("http://127.0.0.1:8080/").send().await.unwrap();
                    let _b = r.bytes().await.unwrap();
                    n.fetch_add(1, Ordering::Relaxed);
                    if think > 0 { tokio::time::sleep(Duration::from_millis(think)).await; }
                }
            }
        }));
    }
    for h in hs { h.await.unwrap(); }
    let rss = std::fs::read_to_string("/proc/self/status").unwrap().lines().find(|l| l.starts_with("VmHWM")).unwrap().to_string();
    println!("{mode} rps {} {rss}", n.load(Ordering::Relaxed) / secs);
}
