//! HTTP client for vusers.
//!
//! Plain `http://` requests are sent and read directly on the socket by the vuser's own
//! task. That leaves out everything a general-purpose client does per request (parsing the
//! URL, building header maps, handing the request to a connection task and waiting to be
//! woken by it), which used to cost more than the network system calls.
//!
//! Everything that needs more than that (`https://`, a proxy from the environment,
//! `user:password@` URLs, headers that change the framing, requests that cannot be built)
//! goes through reqwest, which also produces the error for invalid requests.
//!
//! Both paths behave the same: HTTP/1.1, keep-alive connections shared by all vusers and
//! reused most-recent-first, at most 10 redirects, and a timeout that covers everything
//! from connecting to the last body byte.

mod response;

use crate::options::Options;
use anyhow::{Context as _, Result};
use bytes::Bytes;
use hyper::header::{self, HeaderMap, HeaderName, HeaderValue};
use hyper::{Method, Uri};
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::client::proxy::matcher::Matcher;
use reqwest::Url;
use response::Decoder;
pub use response::Reply;
use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::future::{poll_fn, Future};
use std::io::{ErrorKind, IoSlice};
use std::pin::{pin, Pin};
use std::sync::{Arc, Mutex, MutexGuard, RwLock};
use std::task::{ready, Context, Poll};
use std::time::{Duration, Instant};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::TcpStream;
use tokio::time::Sleep;
use tower_service::Service;

const USER_AGENT: &str = concat!("sgrinder/", env!("CARGO_PKG_VERSION"));
const IDLE_TIMEOUT: Duration = Duration::from_secs(90);
/// Keeps `Instant` arithmetic from overflowing on absurd `--timeout` values.
const MAX_TIMEOUT: Duration = Duration::from_secs(365 * 86_400);
const MAX_REDIRECTS: usize = 10;
/// Parsed URLs remembered. Scripts that build a new URL every time pay for parsing each
/// one, as before.
const URL_CACHE: usize = 4096;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

/// A request that got no complete response.
#[derive(Debug)]
pub struct Failure {
    /// Short category used as the key in reports ("timeout", "connection failed", ...).
    pub kind: &'static str,
    /// Full description including the source chain.
    pub detail: String,
}

/// One request as the script wrote it.
pub struct Call<'a> {
    pub method: Method,
    pub url: &'a str,
    pub headers: &'a [(String, String)],
    pub body: Option<Bytes>,
    pub timeout: Duration,
}

/// A request that this client sends itself.
struct Outgoing {
    method: Method,
    /// Only what the script set.
    headers: HeaderMap,
    body: Option<Bytes>,
}

/// Shared by every vuser of the process.
pub struct Client {
    fallback: reqwest::Client,
    connector: HttpConnector,
    connect_timeout: Duration,
    proxies: Matcher,
    /// By URL as written in the script. `None`: has to go through reqwest.
    urls: RwLock<HashMap<Box<str>, Option<Arc<Target>>>>,
    /// Idle connections by `host:port`, most recently used last.
    idle: Mutex<HashMap<Arc<str>, VecDeque<Conn>>>,
}

/// Per-vuser state.
#[derive(Default)]
pub struct Session {
    timer: Mutex<Option<Pin<Box<Sleep>>>>,
}

/// A parsed `http://` URL.
struct Target {
    url: Url,
    /// Where to connect.
    origin: Uri,
    /// Path and query, as sent in the request line.
    path: String,
    /// Value of the Host header.
    host: String,
    pool_key: Arc<str>,
    /// Ready-made head of a GET request without extra headers.
    plain_get: Vec<u8>,
}

impl Client {
    pub fn new(opts: &Options) -> Result<Self> {
        let connect_timeout = opts.timeout.min(Duration::from_secs(10));
        let fallback = reqwest::Client::builder()
            .tcp_nodelay(true)
            .pool_max_idle_per_host(opts.vusers.min(100_000) as usize)
            .pool_idle_timeout(IDLE_TIMEOUT)
            .connect_timeout(connect_timeout)
            .tls_danger_accept_invalid_certs(opts.insecure)
            .user_agent(USER_AGENT)
            .build()
            .context("failed to build HTTP client")?;
        // Same socket options as reqwest's defaults.
        let mut connector = HttpConnector::new();
        connector.set_nodelay(true);
        connector.set_connect_timeout(Some(connect_timeout));
        connector.set_keepalive(Some(Duration::from_secs(15)));
        connector.set_keepalive_interval(Some(Duration::from_secs(15)));
        connector.set_keepalive_retries(Some(3));
        #[cfg(target_os = "linux")]
        connector.set_tcp_user_timeout(Some(Duration::from_secs(30)));
        Ok(Self {
            fallback,
            connector,
            connect_timeout,
            proxies: Matcher::from_system(),
            urls: RwLock::default(),
            idle: Mutex::new(HashMap::new()),
        })
    }

    /// Sends the request, follows redirects and reads the whole body. The returned
    /// duration runs from just before sending (connecting included) to the last body byte.
    pub async fn send(
        &self,
        session: &Session,
        call: Call<'_>,
    ) -> (Duration, Result<Reply, Failure>) {
        let Some((target, req)) = self.prepare(&call) else {
            return self.send_fallback(call).await;
        };
        let start = Instant::now();
        let work = self.follow(target, req);
        let out = match with_deadline(&session.timer, start + call.timeout.min(MAX_TIMEOUT), work)
            .await
        {
            Some(r) => r,
            None => Err(Failure {
                kind: "timeout",
                detail: format!(
                    "error sending request for url ({}): operation timed out",
                    call.url
                ),
            }),
        };
        (start.elapsed(), out)
    }

    /// `None` when the request has to go through reqwest.
    fn prepare(&self, call: &Call<'_>) -> Option<(Arc<Target>, Outgoing)> {
        let target = self.lookup(call.url)?;
        if call.method == Method::CONNECT {
            return None;
        }
        let mut headers = HeaderMap::with_capacity(call.headers.len());
        for (k, v) in call.headers {
            let name = HeaderName::from_bytes(k.as_bytes()).ok()?;
            // These change how the message or the connection works.
            if matches!(
                name,
                header::CONNECTION
                    | header::CONTENT_LENGTH
                    | header::EXPECT
                    | header::TE
                    | header::TRANSFER_ENCODING
                    | header::UPGRADE
            ) {
                return None;
            }
            headers.append(name, HeaderValue::from_str(v).ok()?);
        }
        Some((
            target,
            Outgoing {
                method: call.method.clone(),
                headers,
                body: call.body.clone(),
            },
        ))
    }

    fn lookup(&self, url: &str) -> Option<Arc<Target>> {
        let known = self.urls.read().unwrap_or_else(|p| p.into_inner());
        if let Some(t) = known.get(url) {
            return t.clone();
        }
        drop(known);
        let target = Url::parse(url).ok().and_then(|u| self.target(u));
        let mut known = self.urls.write().unwrap_or_else(|p| p.into_inner());
        let full = known.len() >= URL_CACHE;
        let old = full.then(|| std::mem::take(&mut *known));
        known.insert(url.into(), target.clone());
        // A full cache is dropped after the lock is released.
        drop(known);
        drop(old);
        target
    }

    fn target(&self, url: Url) -> Option<Arc<Target>> {
        if url.scheme() != "http" || !url.username().is_empty() || url.password().is_some() {
            return None;
        }
        let full: Uri = url.as_str().parse().ok()?;
        if self.proxies.intercept(&full).is_some() {
            return None;
        }
        let host = url.host_str()?;
        // `Url` drops the default port, so this is what belongs in the Host header.
        let authority = match url.port() {
            Some(p) => format!("{host}:{p}"),
            None => host.to_string(),
        };
        let mut target = Target {
            origin: format!("http://{authority}/").parse().ok()?,
            path: full.path_and_query()?.as_str().to_string(),
            pool_key: authority.as_str().into(),
            host: authority,
            plain_get: Vec::new(),
            url,
        };
        target.plain_get = request_head(&target, &Method::GET, &HeaderMap::new(), None);
        Some(Arc::new(target))
    }

    async fn follow(&self, mut target: Arc<Target>, mut req: Outgoing) -> Result<Reply, Failure> {
        let mut redirects = 0;
        loop {
            let reply = self.exchange(&target, &req).await?;
            let Some(next) = redirect_location(&reply, &target.url) else {
                return Ok(reply);
            };
            if redirects == MAX_REDIRECTS {
                return Err(Failure {
                    kind: "redirect error",
                    detail: format!(
                        "error following redirect for url ({}): too many redirects",
                        target.url
                    ),
                });
            }
            redirects += 1;
            // Same rules as reqwest (and browsers): 303 always becomes a GET, 301/302 turn
            // a POST into a GET, 307/308 repeat the request unchanged.
            let to_get = match reply.status {
                303 => true,
                301 | 302 => req.method == Method::POST,
                _ => false,
            };
            if to_get {
                if req.method != Method::HEAD {
                    req.method = Method::GET;
                }
                req.body = None;
                for h in [header::CONTENT_TYPE, header::CONTENT_ENCODING] {
                    req.headers.remove(h);
                }
            }
            // Credentials must not follow a redirect to another origin.
            if next.origin() != target.url.origin() {
                for h in [
                    header::AUTHORIZATION,
                    header::COOKIE,
                    HeaderName::from_static("cookie2"),
                    header::PROXY_AUTHORIZATION,
                    header::WWW_AUTHENTICATE,
                ] {
                    req.headers.remove(h);
                }
            }
            let mut referer = target.url.clone();
            referer.set_fragment(None);
            if let Ok(v) = HeaderValue::from_str(referer.as_str()) {
                req.headers.insert(header::REFERER, v);
            }
            match self.target(next.clone()) {
                Some(t) => target = t,
                None => return self.hand_over(next, req).await,
            }
        }
    }

    /// Continues a redirect chain with reqwest, e.g. from `http://` to `https://`.
    async fn hand_over(&self, url: Url, req: Outgoing) -> Result<Reply, Failure> {
        let mut r = self.fallback.request(req.method, url).headers(req.headers);
        if let Some(b) = req.body {
            r = r.body(b);
        }
        read_reqwest(r).await
    }

    async fn send_fallback(&self, call: Call<'_>) -> (Duration, Result<Reply, Failure>) {
        let mut req = self
            .fallback
            .request(call.method, call.url)
            .timeout(call.timeout);
        for (k, v) in call.headers {
            req = req.header(k.as_str(), v.as_str());
        }
        if let Some(b) = call.body {
            req = req.body(b);
        }
        let start = Instant::now();
        let out = read_reqwest(req).await;
        (start.elapsed(), out)
    }

    /// One request and its complete response, without redirects.
    async fn exchange(&self, target: &Target, req: &Outgoing) -> Result<Reply, Failure> {
        let mut conn = match self.checkout(&target.pool_key) {
            Some(c) => c,
            None => self.connect(target).await?,
        };
        let built;
        let head = if req.method == Method::GET && req.headers.is_empty() && req.body.is_none() {
            &target.plain_get
        } else {
            built = request_head(target, &req.method, &req.headers, req.body.as_deref());
            &built
        };
        let body = req.body.as_deref().unwrap_or_default();
        let (reply, reusable) = conn
            .exchange(head, body, req.method == Method::HEAD)
            .await
            .map_err(|e| {
                let (kind, what) = if e.in_body {
                    ("response body error", "request or response body error")
                } else {
                    ("request error", "error sending request")
                };
                Failure {
                    kind: if e.timed_out { "timeout" } else { kind },
                    detail: format!("{what} for url ({}): {}", target.url, e.reason),
                }
            })?;
        if reusable {
            self.release(&target.pool_key, conn);
        }
        Ok(reply)
    }

    /// Takes the most recently used idle connection that is still open.
    fn checkout(&self, key: &str) -> Option<Conn> {
        loop {
            let conn = lock(&self.idle).get_mut(key)?.pop_back()?;
            if conn.idle_since.elapsed() < IDLE_TIMEOUT && conn.is_open() {
                return Some(conn);
            }
        }
    }

    fn release(&self, key: &Arc<str>, mut conn: Conn) {
        conn.idle_since = Instant::now();
        let mut expired = Vec::new();
        let mut idle = lock(&self.idle);
        let list = match idle.get_mut(key) {
            Some(l) => l,
            None => idle.entry(key.clone()).or_default(),
        };
        while list
            .front()
            .is_some_and(|c| conn.idle_since - c.idle_since >= IDLE_TIMEOUT)
        {
            expired.extend(list.pop_front());
        }
        list.push_back(conn);
        // Sockets in `expired` are closed after the lock is released.
        drop(idle);
    }

    async fn connect(&self, target: &Target) -> Result<Conn, Failure> {
        let failure = |kind, reason: String| Failure {
            kind,
            detail: format!(
                "error sending request for url ({}): client error (Connect): {reason}",
                target.url
            ),
        };
        let mut connector = self.connector.clone();
        // The connector's own timeout does not cover name resolution; this one does.
        let stream =
            tokio::time::timeout(self.connect_timeout, connector.call(target.origin.clone()))
                .await
                .map_err(|_| failure("timeout", "operation timed out".into()))?
                .map_err(|e| {
                    let kind = if timed_out(&e) {
                        "timeout"
                    } else {
                        "connection failed"
                    };
                    failure(kind, chain(&e))
                })?;
        Ok(Conn {
            stream: stream.into_inner(),
            idle_since: Instant::now(),
        })
    }
}

/// The request line and headers.
fn request_head(
    target: &Target,
    method: &Method,
    headers: &HeaderMap,
    body: Option<&[u8]>,
) -> Vec<u8> {
    let mut out = Vec::with_capacity(256);
    let mut put = |parts: [&[u8]; 4]| parts.iter().for_each(|p| out.extend_from_slice(p));
    put([
        method.as_str().as_bytes(),
        b" ",
        target.path.as_bytes(),
        b" HTTP/1.1\r\n",
    ]);
    for (k, v) in headers {
        put([k.as_str().as_bytes(), b": ", v.as_bytes(), b"\r\n"]);
    }
    let defaults = [
        (header::ACCEPT, "*/*"),
        (header::USER_AGENT, USER_AGENT),
        (header::HOST, &target.host),
    ];
    for (k, v) in defaults {
        if !headers.contains_key(&k) {
            put([k.as_str().as_bytes(), b": ", v.as_bytes(), b"\r\n"]);
        }
    }
    if let Some(b) = body.filter(|b| !b.is_empty()) {
        put([
            b"content-length: ",
            b.len().to_string().as_bytes(),
            b"\r\n",
            b"",
        ]);
    }
    put([b"\r\n", b"", b"", b""]);
    out
}

/// An open connection.
struct Conn {
    stream: TcpStream,
    idle_since: Instant,
}

/// Why an exchange failed, and whether the response head had arrived by then.
struct Broken {
    in_body: bool,
    timed_out: bool,
    reason: String,
}

impl Conn {
    /// Sends the request and reads the response. The second value says whether the
    /// connection can be used again.
    ///
    /// Reading starts before a large request body is completely sent: a server may answer
    /// early, for example to reject an upload.
    async fn exchange(
        &mut self,
        head: &[u8],
        body: &[u8],
        head_request: bool,
    ) -> Result<(Reply, bool), Broken> {
        let mut out = [IoSlice::new(head), IoSlice::new(body)];
        let mut out = &mut out[..];
        let mut decoder = Decoder::new(head_request);
        let mut write_error = None;
        let done = poll_fn(|cx| loop {
            let mut progress = false;
            if !out.is_empty() {
                let mut stream = Pin::new(&mut self.stream);
                // Requests without a body are a single buffer, which a plain send handles
                // a little faster.
                let sent = match &*out {
                    [one] => stream.as_mut().poll_write(cx, one),
                    [one, rest] if rest.is_empty() => stream.as_mut().poll_write(cx, one),
                    many => stream.as_mut().poll_write_vectored(cx, many),
                };
                match sent {
                    Poll::Ready(Ok(n)) if n > 0 => {
                        IoSlice::advance_slices(&mut out, n);
                        progress = true;
                    }
                    Poll::Ready(r) => {
                        // The server may still have sent a response before closing.
                        write_error = Some(r.err().unwrap_or(ErrorKind::WriteZero.into()));
                        out = &mut [];
                        progress = true;
                    }
                    Poll::Pending => {}
                }
            }
            match self.poll_receive(cx, &mut decoder) {
                Poll::Ready(Ok(true)) => return Poll::Ready(Ok(())),
                Poll::Ready(Ok(false)) => progress = true,
                Poll::Ready(Err(e)) => return Poll::Ready(Err(e)),
                Poll::Pending => {}
            }
            if !progress {
                return Poll::Pending;
            }
        })
        .await;
        match done {
            Ok(()) => {
                let reusable = decoder.keep_alive() && out.is_empty() && write_error.is_none();
                Ok((decoder.finish(), reusable))
            }
            Err(e) => {
                let e = match write_error {
                    Some(w) if !decoder.head_done() => w,
                    _ => e,
                };
                Err(Broken {
                    in_body: decoder.head_done(),
                    timed_out: e.kind() == ErrorKind::TimedOut,
                    reason: e.to_string(),
                })
            }
        }
    }

    /// Reads what has arrived. Ready(true) when the response is complete.
    fn poll_receive(
        &mut self,
        cx: &mut Context<'_>,
        decoder: &mut Decoder,
    ) -> Poll<std::io::Result<bool>> {
        thread_local! {
            /// Shared by all connections of a worker thread, so idle and waiting
            /// connections need no buffer of their own.
            static BUFFER: RefCell<Vec<u8>> = RefCell::new(vec![0; 64 * 1024]);
        }
        BUFFER.with_borrow_mut(|b| {
            let mut buf = ReadBuf::new(b);
            ready!(Pin::new(&mut self.stream).poll_read(cx, &mut buf))?;
            let step = if buf.filled().is_empty() {
                decoder.eof().map(|()| true)
            } else {
                decoder.push(buf.filled())
            };
            Poll::Ready(step.map_err(std::io::Error::other))
        })
    }

    /// False if the server closed the connection (or sent something unasked) while it was
    /// idle. Costs no system call unless something did arrive.
    fn is_open(&self) -> bool {
        matches!(self.stream.try_read(&mut [0; 1]), Err(e) if e.kind() == ErrorKind::WouldBlock)
    }
}

/// Runs `fut` until `deadline`; `None` if the deadline passed first.
///
/// The timer is kept between requests and only moved when it fires (or when a request
/// has an earlier deadline). Registering and cancelling a timer for every request costs
/// more than an occasional early wake-up.
async fn with_deadline<T>(
    slot: &Mutex<Option<Pin<Box<Sleep>>>>,
    deadline: Instant,
    fut: impl Future<Output = T>,
) -> Option<T> {
    let deadline = tokio::time::Instant::from_std(deadline);
    let mut timer = match lock(slot).take() {
        Some(mut t) => {
            if t.is_elapsed() || t.deadline() > deadline {
                t.as_mut().reset(deadline);
            }
            t
        }
        None => Box::pin(tokio::time::sleep_until(deadline)),
    };
    let mut fut = pin!(fut);
    let out = poll_fn(|cx| {
        if let Poll::Ready(v) = fut.as_mut().poll(cx) {
            return Poll::Ready(Some(v));
        }
        while timer.as_mut().poll(cx).is_ready() {
            if tokio::time::Instant::now() >= deadline {
                return Poll::Ready(None);
            }
            timer.as_mut().reset(deadline);
        }
        Poll::Pending
    })
    .await;
    *lock(slot) = Some(timer);
    out
}

/// `None` if `m` is not a valid HTTP method. Lower case is accepted.
pub fn parse_method(m: &str) -> Option<Method> {
    match m {
        "GET" => Some(Method::GET),
        "POST" => Some(Method::POST),
        _ => Method::from_bytes(m.to_ascii_uppercase().as_bytes()).ok(),
    }
}

/// Where a redirect response points to; `None` if it is not one that can be followed.
fn redirect_location(reply: &Reply, base: &Url) -> Option<Url> {
    if !matches!(reply.status, 301 | 302 | 303 | 307 | 308) {
        return None;
    }
    let loc = reply.header("location")?;
    base.join(std::str::from_utf8(loc).ok()?).ok()
}

async fn read_reqwest(req: reqwest::RequestBuilder) -> Result<Reply, Failure> {
    let read = async {
        let mut resp = req.send().await?;
        let status = resp.status().as_u16();
        let headers = std::mem::take(resp.headers_mut());
        Ok(Reply::from_parts(status, &headers, &resp.bytes().await?))
    };
    read.await.map_err(|e: reqwest::Error| Failure {
        kind: classify(&e),
        detail: chain(&e),
    })
}

fn classify(e: &reqwest::Error) -> &'static str {
    if e.is_timeout() {
        "timeout"
    } else if e.is_connect() {
        "connection failed"
    } else if e.is_builder() {
        "invalid request"
    } else if e.is_body() || e.is_decode() {
        "response body error"
    } else if e.is_redirect() {
        "redirect error"
    } else {
        "request error"
    }
}

/// The error and everything that caused it, in one line.
fn chain(e: &(dyn std::error::Error + 'static)) -> String {
    let mut s = e.to_string();
    let mut src = e.source();
    while let Some(c) = src {
        s.push_str(": ");
        s.push_str(&c.to_string());
        src = c.source();
    }
    s
}

fn timed_out(e: &(dyn std::error::Error + 'static)) -> bool {
    let mut next = Some(e);
    while let Some(e) = next {
        if e.downcast_ref::<std::io::Error>()
            .is_some_and(|io| io.kind() == std::io::ErrorKind::TimedOut)
        {
            return true;
        }
        next = e.source();
    }
    false
}
