//! Every vuser keeps its own cookies, like a separate browser.

use sgrinder_engine::runner::CancelToken;
use sgrinder_engine::{run, Options, Report, RunConfig};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// `/login` sets a session cookie of its own for each caller and redirects to `/`, which
/// answers with the Cookie header it received. `/logout` expires the cookie.
async fn server() -> u16 {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let logins = Arc::new(AtomicU64::new(0));
    tokio::spawn(async move {
        while let Ok((mut s, _)) = l.accept().await {
            let logins = logins.clone();
            tokio::spawn(async move {
                let mut buf = Vec::new();
                while let Ok(b) = s.read_u8().await {
                    buf.push(b);
                    if !buf.ends_with(b"\r\n\r\n") {
                        continue;
                    }
                    let head = String::from_utf8_lossy(&buf).to_string();
                    buf.clear();
                    let got = head
                        .lines()
                        .find_map(|l| l.strip_prefix("cookie: "))
                        .unwrap_or("none");
                    let (status, extra) = match head.split(' ').nth(1).unwrap() {
                        "/login" => {
                            let n = logins.fetch_add(1, Ordering::SeqCst);
                            ("302 Found", format!("Location: /\r\nSet-Cookie: sid=s{n}; Path=/; HttpOnly\r\nSet-Cookie: admin=1; Path=/admin\r\n"))
                        }
                        "/logout" => ("200 OK", "Set-Cookie: sid=x; Path=/; Max-Age=0\r\n".into()),
                        _ => ("200 OK", String::new()),
                    };
                    let len = got.len();
                    let r =
                        format!("HTTP/1.1 {status}\r\nContent-Length: {len}\r\n{extra}\r\n{got}");
                    if s.write_all(r.as_bytes()).await.is_err() {
                        return;
                    }
                }
            });
        }
    });
    port
}

async fn go(src: String, vusers: u64) -> Report {
    let r = run(
        RunConfig {
            source: src,
            chunk_name: "test".into(),
            options: Options {
                vusers,
                iterations: Some(3),
                duration: Duration::ZERO,
                ..Default::default()
            },
            ..Default::default()
        },
        CancelToken::new(),
        |_| {},
    )
    .await
    .unwrap();
    assert!(r.script_errors.is_empty(), "{:?}", r.script_errors);
    for (name, c) in &r.checks {
        assert!(c.passes > 0 && c.fails == 0, "check {name}: {c:?}");
    }
    r
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_login_lasts_and_is_not_shared() {
    let port = server().await;
    let src = format!(
        r#"local base = "http://127.0.0.1:{port}"
           function init(vu)
             check(http.get(base .. "/").body == "none", "starts empty")
             -- The cookie already counts for the redirect that follows the login.
             vu.sid = http.get(base .. "/login").body
             check(vu.sid:match("^sid=s%d+$") ~= nil, "sent after the redirect")
           end
           function run(vu)
             check(http.get(base .. "/").body == vu.sid, "own cookie on every request")
             local both = http.get(base .. "/admin").body
             check(both:find(vu.sid, 1, true) and both:find("admin=1", 1, true), "path is respected")
             local own = http.get(base .. "/", {{ headers = {{ cookie = "a=b" }} }})
             check(own.body == "a=b", "a header in the script wins")
             check(http.get("http://localhost:{port}/").body == "none", "not sent to another host")
           end"#
    );
    go(src, 8).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn cookies_end_by_expiry_or_clear() {
    let port = server().await;
    let src = format!(
        r#"local base = "http://127.0.0.1:{port}"
           function run(vu)
             check(http.get(base .. "/login").body ~= "none", "logged in")
             http.get(base .. "/logout")
             check(http.get(base .. "/").body == "none", "expired")
             http.get(base .. "/login")
             http.clear_cookies()
             check(http.get(base .. "/").body == "none", "cleared")
           end"#
    );
    go(src, 2).await;
}
