//! The HTTP client as scripts see it, against a server that sends exact bytes. Checks what
//! a load test depends on: every response is read correctly, every failure is counted in
//! the right category, and connections are reused only when that is safe.

use sgrinder_engine::runner::CancelToken;
use sgrinder_engine::{run, Options, Report, RunConfig};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio_rustls::rustls::crypto::aws_lc_rs;
use tokio_rustls::rustls::pki_types::{CertificateDer, PrivatePkcs8KeyDer};
use tokio_rustls::rustls::ServerConfig;
use tokio_rustls::TlsAcceptor;

/// What the server saw: (connection number, request head, body length).
type Log = Arc<Mutex<Vec<(usize, String, usize)>>>;

/// Answers by path. `None` closes the connection without an answer; the flag says whether
/// to close it after the answer.
fn answer(path: &str, port: u16) -> Option<(String, bool)> {
    let text = |status: &str, extra: &str, body: &str| {
        let len = body.len();
        format!("HTTP/1.1 {status}\r\nContent-Length: {len}\r\n{extra}\r\n{body}")
    };
    let to = |status: &str, loc: &str| text(status, &format!("Location: {loc}\r\n"), "moved");
    Some(match path {
        "/chunked" => (
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n"
                .into(),
            false,
        ),
        "/until-close" => ("HTTP/1.1 200 OK\r\n\r\nto the end".into(), true),
        // Announces keep-alive but closes anyway.
        "/silent-close" => (text("200 OK", "", "ok"), true),
        "/cut" => (
            "HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nabc".into(),
            true,
        ),
        "/garbage" => ("hello there\r\n\r\n".into(), true),
        "/drop" => return None,
        "/hang" => (
            "HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nabc".into(),
            false,
        ),
        "/301" => (to("301 Moved", "/ok"), false),
        "/303" => (to("303 See Other", "ok?x=1#frag"), false),
        "/307" => (to("307 Temporary", "/ok"), false),
        "/loop" => (to("302 Found", "/loop"), false),
        "/away" => (
            to("302 Found", &format!("http://localhost:{port}/301")),
            false,
        ),
        _ => (text("200 OK", "X-Path: yes\r\n", "ok"), false),
    })
}

async fn serve(
    mut s: impl AsyncRead + AsyncWrite + Unpin,
    id: usize,
    port: u16,
    log: Log,
) -> std::io::Result<()> {
    let mut buf = Vec::new();
    loop {
        let end = loop {
            if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                break i + 4;
            }
            if s.read_buf(&mut buf).await? == 0 {
                return Ok(());
            }
        };
        let head = String::from_utf8_lossy(&buf[..end]).into_owned();
        buf.drain(..end);
        let target = head.split(' ').nth(1).unwrap_or("").to_string();
        let path = target.split('?').next().unwrap_or("");
        if path == "/reject" {
            // Answers before the upload is complete, then stops reading.
            log.lock().unwrap().push((id, head, 0));
            s.write_all(b"HTTP/1.1 413 Too Large\r\nContent-Length: 2\r\n\r\nno")
                .await?;
            tokio::time::sleep(Duration::from_millis(300)).await;
            return Ok(());
        }
        let len = head
            .lines()
            .find_map(|l| l.strip_prefix("content-length: "))
            .map_or(0, |v| v.parse().unwrap());
        while buf.len() < len {
            if s.read_buf(&mut buf).await? == 0 {
                return Ok(());
            }
        }
        buf.drain(..len);
        log.lock().unwrap().push((id, head, len));
        let Some((wire, close)) = answer(path, port) else {
            return Ok(());
        };
        s.write_all(wire.as_bytes()).await?;
        if close {
            return Ok(());
        }
    }
}

async fn server() -> (u16, Log) {
    server_with(None).await
}

/// `https://` with a certificate that nobody trusts.
async fn tls_server() -> (u16, Log) {
    let cert = CertificateDer::from(&include_bytes!("tls/cert.der")[..]);
    let key = PrivatePkcs8KeyDer::from(&include_bytes!("tls/key.der")[..]);
    let provider = Arc::new(aws_lc_rs::default_provider());
    let config = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![cert], key.into())
        .unwrap();
    server_with(Some(TlsAcceptor::from(Arc::new(config)))).await
}

async fn server_with(tls: Option<TlsAcceptor>) -> (u16, Log) {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let log = Log::default();
    let out = log.clone();
    tokio::spawn(async move {
        for id in 0..=usize::MAX {
            let (s, _) = l.accept().await.unwrap();
            let (tls, log) = (tls.clone(), log.clone());
            tokio::spawn(async move {
                match tls {
                    None => serve(s, id, port, log).await,
                    Some(tls) => serve(tls.accept(s).await?, id, port, log).await,
                }
            });
        }
    });
    (port, out)
}

/// Runs `body` once in one vuser. `BASE` and `eq(name, got, want)` are available to it.
async fn script(port: u16, body: &str) -> Report {
    let source = format!(
        r#"local BASE = "http://127.0.0.1:{port}"
           local function eq(name, got, want)
             if got ~= want then
               error(name .. ": got " .. tostring(got) .. ", want " .. tostring(want))
             end
             check(true, "compared")
           end
           function run(vu) {body} end"#
    );
    let r = run(
        RunConfig {
            source,
            chunk_name: "test".into(),
            options: Options {
                duration: Duration::from_secs(20),
                iterations: Some(1),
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
    assert_eq!(r.end_reason, "iterations");
    r
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn reads_every_kind_of_body_and_reuses_the_connection() {
    let (port, log) = server().await;
    let r = script(
        port,
        r#"local r = http.get(BASE .. "/chunked")
           eq("body", r.body, "abcde") eq("size", r.size, 5)
           r = http.get(BASE .. "/ok", { name = "n", discard_body = true })
           eq("discarded", r.body, nil) eq("size", r.size, 2)
           eq("header", r.headers["x-path"], "yes") eq("name", r.name, "n")
           r = http.post(BASE .. "/ok", ("x"):rep(3000000))
           eq("method", r.method, "POST") eq("url", r.url, BASE .. "/ok")
           eq("head", http.head(BASE .. "/ok").status, 200)"#,
    )
    .await;
    assert_eq!((r.total.count, r.total.errors), (4, 0));
    assert_eq!(r.total.bytes, 5 + 2 + 2);
    let log = log.lock().unwrap();
    assert_eq!(log[2].2, 3_000_000);
    // The server answers HEAD with a body, which is wrong; nothing follows on that
    // connection. Everything before it shares one connection.
    assert!(log.iter().all(|(id, ..)| *id == 0), "{log:?}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn closed_connections_are_replaced_without_errors() {
    let (port, log) = server().await;
    let r = script(
        port,
        r#"eq("close", http.get(BASE .. "/until-close").body, "to the end")
           for i = 1, 5 do
             eq("ok", http.get(BASE .. "/silent-close").status, 200)
             sleep(0.05)
           end"#,
    )
    .await;
    assert_eq!((r.total.count, r.total.errors), (6, 0));
    assert_eq!(log.lock().unwrap().last().unwrap().0, 5);
    assert_eq!(r.total.phases.unwrap().connects, 6);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn failures_are_counted_by_kind() {
    let (port, _) = server().await;
    let r = script(
        port,
        r#"for _, p in ipairs{ "/cut", "/garbage", "/drop" } do
             local r = http.get(BASE .. p, { name = p })
             eq(p, r.status, 0) eq(p, r.ok, false) eq(p, r.body, "")
           end
           local r = http.get(BASE .. "/hang", { name = "/hang", timeout = 0.2 })
           eq("hang", r.error:match("^timeout") ~= nil, true)
           eq("in time", r.duration_ms >= 200 and r.duration_ms < 1000, true)
           -- The timer of the previous request must not cut this one short.
           eq("next", http.get(BASE .. "/ok", { timeout = 5 }).status, 200)
           eq("early answer", http.post(BASE .. "/reject", ("x"):rep(20000000)).status, 413)
           eq("url", http.get("nonsense", { name = "url" }).status, 0)"#,
    )
    .await;
    let kind = |n: &str| r.requests[n].error_kinds.keys().next().unwrap().clone();
    assert_eq!(kind("/cut"), "response body error");
    assert_eq!(kind("/garbage"), "request error");
    assert_eq!(kind("/drop"), "request error");
    assert_eq!(kind("/hang"), "timeout");
    assert_eq!(kind("url"), "invalid request");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn redirects() {
    let (port, log) = server().await;
    let r = script(
        port,
        r#"local o = { headers = { Authorization = "secret", ["Content-Type"] = "text/plain" } }
           eq("301", http.post(BASE .. "/301", "body", o).body, "ok")
           eq("303", http.put(BASE .. "/303", "body").body, "ok")
           eq("307", http.post(BASE .. "/307", "body", o).body, "ok")
           eq("loop", http.get(BASE .. "/loop", { name = "loop" }).status, 0)
           eq("away", http.get(BASE .. "/away", o).body, "ok")"#,
    )
    .await;
    // A redirect chain is one request in the report.
    assert_eq!((r.total.count, r.total.errors), (5, 1));
    assert_eq!(r.requests["loop"].error_kinds["redirect error"], 1);
    let log = log.lock().unwrap();
    let line = |i: usize| log[i].1.lines().next().unwrap();
    assert_eq!(line(1), "GET /ok HTTP/1.1");
    assert!(log[1].1.contains("authorization: secret"));
    assert!(!log[1].1.contains("content-type"));
    assert!(log[1]
        .1
        .contains(&format!("referer: http://127.0.0.1:{port}/301")));
    assert_eq!(line(3), "GET /ok?x=1 HTTP/1.1");
    assert_eq!((line(5), log[5].2), ("POST /ok HTTP/1.1", 4));
    assert_eq!(log.iter().filter(|l| l.1.contains(" /loop ")).count(), 11);
    // Another origin never sees the credentials, not even after a second redirect.
    let away: Vec<_> = log
        .iter()
        .skip_while(|l| !l.1.contains(" /away "))
        .collect();
    assert_eq!(away.len(), 3);
    assert!(away[0].1.contains("authorization"));
    assert!(!away[1].1.contains("authorization") && !away[2].1.contains("authorization"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn waiting_works_inside_the_scripts_own_coroutines() {
    let (port, _) = server().await;
    let r = script(
        port,
        r#"local pages = coroutine.wrap(function(first)
             eq("argument", first, "a")
             for i = 1, 3 do
               sleep(0.001)
               coroutine.yield(http.get(BASE .. "/ok").body .. i)
             end
           end)
           eq("1", pages("a"), "ok1") eq("2", pages(), "ok2") eq("3", pages(), "ok3")
           local co = coroutine.create(function() http.get(BASE .. "/ok") error("inner") end)
           local ok, e = coroutine.resume(co)
           eq("error", ok, false) eq("message", e:match("inner"), "inner")
           eq("wrapped error", pcall(coroutine.wrap(function() error({}) end)), false)
           coroutine.yield("ignored")"#,
    )
    .await;
    assert_eq!((r.total.count, r.total.errors), (4, 0));
}

/// Connections the server saw, as the sorted sets of vusers that used each of them.
fn users_by_connection(log: &Log) -> Vec<Vec<String>> {
    let mut seen = std::collections::BTreeMap::<usize, std::collections::BTreeSet<String>>::new();
    for (id, head, _) in log.lock().unwrap().iter() {
        let user = head.lines().find_map(|l| l.strip_prefix("x-vu: ")).unwrap();
        seen.entry(*id).or_default().insert(user.to_string());
    }
    seen.into_values()
        .map(|s| s.into_iter().collect())
        .collect()
}

/// Think time leaves connections idle, which is when a shared pool would hand them to
/// another vuser.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn every_vuser_keeps_a_connection_of_its_own() {
    // `Connection: keep-alive` changes nothing but takes the path through reqwest.
    for extra in ["", "Connection = 'keep-alive',"] {
        for tls in [false, true] {
            let (scheme, (port, log)) = match tls {
                false => ("http", server().await),
                true => ("https", tls_server().await),
            };
            let r = run(
                RunConfig {
                    source: format!(
                        r#"function run(vu)
                             local o = {{ headers = {{ {extra} ["X-Vu"] = tostring(vu.id) }} }}
                             local r = http.get("{scheme}://localhost:{port}/ok", o)
                             check(r.body == "ok", "ok")
                             sleep(0.02 + vu.id * 0.001)
                           end"#
                    ),
                    chunk_name: "test".into(),
                    options: Options {
                        vusers: 20,
                        duration: Duration::from_secs(20),
                        iterations: Some(8),
                        insecure: true,
                        ..Default::default()
                    },
                    ..Default::default()
                },
                CancelToken::new(),
                |_| {},
            )
            .await
            .unwrap();
            assert_eq!(
                (r.total.count, r.total.errors),
                (160, 0),
                "{scheme} {extra}"
            );
            let users = users_by_connection(&log);
            assert!(users.iter().all(|u| u.len() == 1), "{users:?}");
            if extra.is_empty() {
                assert_eq!(users.len(), 20, "{scheme}");
            }
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn https() {
    let (port, _) = tls_server().await;
    let go = |insecure| async move {
        let source = format!(
            r#"function run(vu)
                 local base = "https://127.0.0.1:{port}"
                 local r = http.post(base .. "/ok", ("x"):rep(3000000), {{ name = "upload" }})
                 check(r.body == "ok", "upload")
                 check(http.get(base .. "/chunked", {{ name = "get" }}).body == "abcde", "chunked")
                 local r = http.get(base .. "/hang", {{ name = "hang", timeout = 0.2 }})
                 check(r.error:match("^timeout") ~= nil, "timeout")
               end"#
        );
        let config = RunConfig {
            source,
            chunk_name: "test".into(),
            options: Options {
                duration: Duration::from_secs(20),
                iterations: Some(1),
                insecure,
                ..Default::default()
            },
            ..Default::default()
        };
        run(config, CancelToken::new(), |_| {}).await.unwrap()
    };
    let r = go(true).await;
    assert!(r.checks.values().all(|c| c.fails == 0), "{:?}", r.checks);
    // The upload opened the connection, so only it has a TLS phase.
    let tls = |name: &str| r.requests[name].phases.as_ref().unwrap().phases[2].count;
    assert_eq!((tls("upload"), tls("get")), (1, 0));
    // The certificate is rejected unless the test says not to check it.
    let r = go(false).await;
    assert_eq!(r.requests["get"].error_kinds["connection failed"], 1);
}
