//! A tiny HTTP server to aim tests at while developing scripts or benchmarking.
//! Query parameters: `delay_ms` (wait before answering), `status` (response code),
//! `size` (response body bytes). POST bodies are echoed back.

use anyhow::Result;
use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use std::convert::Infallible;
use std::net::SocketAddr;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;

pub struct TargetServer {
    pub addr: SocketAddr,
    shutdown: CancellationToken,
}

impl TargetServer {
    pub fn url(&self) -> String {
        format!("http://{}", self.addr)
    }
}

impl Drop for TargetServer {
    fn drop(&mut self) {
        self.shutdown.cancel();
    }
}

pub async fn start(addr: SocketAddr) -> Result<TargetServer> {
    let listener = TcpListener::bind(addr).await?;
    let addr = listener.local_addr()?;
    let shutdown = CancellationToken::new();
    let token = shutdown.clone();
    tokio::spawn(async move {
        loop {
            let (stream, _) = tokio::select! {
                r = listener.accept() => match r { Ok(s) => s, Err(_) => continue },
                _ = token.cancelled() => break,
            };
            let _ = stream.set_nodelay(true);
            let token = token.clone();
            tokio::spawn(async move {
                let conn = http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), service_fn(handle));
                tokio::select! { _ = conn => {}, _ = token.cancelled() => {} }
            });
        }
    });
    Ok(TargetServer { addr, shutdown })
}

async fn handle(req: Request<Incoming>) -> Result<Response<Full<Bytes>>, Infallible> {
    let mut delay_ms = 0u64;
    let mut status = 200u16;
    let mut size: Option<usize> = None;
    if let Some(q) = req.uri().query() {
        for kv in q.split('&') {
            let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
            match k {
                "delay_ms" => delay_ms = v.parse().unwrap_or(0),
                "status" => status = v.parse().unwrap_or(200),
                "size" => size = v.parse().ok(),
                _ => {}
            }
        }
    }
    let body = req
        .into_body()
        .collect()
        .await
        .map(|b| b.to_bytes())
        .unwrap_or_default();
    if delay_ms > 0 {
        tokio::time::sleep(Duration::from_millis(delay_ms.min(600_000))).await;
    }
    let out = match size {
        Some(n) => Bytes::from(vec![b'x'; n.min(64 << 20)]),
        None if !body.is_empty() => body,
        None => Bytes::from_static(b"{\"ok\":true}"),
    };
    let mut resp = Response::new(Full::new(out));
    *resp.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::OK);
    resp.headers_mut()
        .insert("content-type", "application/json".parse().unwrap());
    Ok(resp)
}
