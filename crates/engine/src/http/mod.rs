//! HTTP client for vusers.
//!
//! Requests are sent and read directly on the connection by the vuser's own task. That leaves out everything a general-purpose client does per request (parsing the
//! URL, building header maps, handing the request to a connection task and waiting to be
//! woken by it), which used to cost more than the network system calls.
//!
//! Everything that needs more than that (a proxy from the environment, `user:password@`
//! URLs, headers that change the framing, requests that cannot be built) goes through
//! reqwest, which also produces the error for invalid requests.
//!
//! Both paths behave the same: HTTP/1.1, keep-alive, at most 10 redirects, and a timeout
//! that covers everything from connecting to the last body byte.
//!
//! Every vuser has connections and TLS sessions of its own, like separate users do. If
//! vusers shared them, a test with think time would open only a few connections, and the
//! server would be spared most of the work that real users cause.

mod cookies;
mod resolve;
mod response;
pub mod tls;

use crate::options::Options;
use crate::phases::{Marks, Phase};
use anyhow::{Context as _, Result};
use bytes::Bytes;
pub use cookies::Cookies;
use hyper::header::{self, HeaderMap, HeaderName, HeaderValue};
use hyper::{Method, Uri};
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::client::proxy::matcher::Matcher;
use reqwest::cookie::CookieStore as _;
use reqwest::Url;
use resolve::Resolver;
use response::Decoder;
pub use response::Reply;
use std::cell::RefCell;
use std::collections::HashMap;
use std::future::{poll_fn, Future};
use std::io::{ErrorKind, IoSlice};
use std::net::{IpAddr, SocketAddr};
use std::pin::{pin, Pin};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, RwLock};
use std::task::{ready, Context, Poll, Waker};
use std::time::{Duration, Instant};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::TcpStream;
use tokio::time::Sleep;
use tokio_rustls::client::TlsStream;
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_rustls::rustls::ClientConfig;
use tokio_rustls::TlsConnector;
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

/// How long a request took, from just before sending (connecting included).
#[derive(Clone, Copy)]
pub struct Timing {
    pub start: Instant,
    /// Until the last body byte, or until it failed.
    pub total: Duration,
    /// Until the response headers had arrived; `None` if they never did.
    pub first_byte: Option<Duration>,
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
    tls: ClientConfig,
    connector: HttpConnector<Resolver>,
    connect_timeout: Duration,
    /// `None` when hosts are pinned: a proxy would resolve the name itself.
    proxies: Option<Matcher>,
    /// Host names to connect to at a fixed address, in lower case.
    hosts: HashMap<String, IpAddr>,
    /// By URL as written in the script. `None`: has to go through reqwest.
    urls: RwLock<HashMap<Box<str>, Option<Arc<Target>>>>,
}

/// Per-vuser state.
#[derive(Default)]
pub struct Session {
    pub cookies: Arc<Cookies>,
    /// Phases of the current request.
    pub marks: Marks,
    timer: Mutex<Option<Pin<Box<Sleep>>>>,
    /// Open connections by [`Target::pool_key`]. A vuser sends one request at a time, so
    /// there is at most one for each server.
    idle: Mutex<Vec<(Arc<str>, Conn)>>,
    /// Created by the first request that needs it.
    tls: OnceLock<Arc<ClientConfig>>,
    fallback: OnceLock<reqwest::Client>,
}

/// A parsed `http://` or `https://` URL.
struct Target {
    url: Url,
    /// Where to connect.
    origin: Uri,
    /// Path and query, as sent in the request line.
    path: String,
    /// Value of the Host header.
    host: String,
    /// Name to verify the certificate against; `None` for `http://`.
    tls_name: Option<ServerName<'static>>,
    /// Scheme, host and port.
    pool_key: Arc<str>,
    /// Ready-made head of a GET request without extra headers.
    plain_get: Vec<u8>,
}

impl Client {
    pub fn new(opts: &Options, hosts: &[(String, IpAddr)]) -> Result<Self> {
        let connect_timeout = opts.timeout.min(Duration::from_secs(10));
        let tls = tls::config(opts.insecure).context("failed to set up TLS")?;
        // Same socket options as reqwest's defaults.
        let mut connector = HttpConnector::new_with_resolver(Resolver::default());
        connector.enforce_http(false);
        connector.set_nodelay(true);
        connector.set_connect_timeout(Some(connect_timeout));
        connector.set_keepalive(Some(Duration::from_secs(15)));
        connector.set_keepalive_interval(Some(Duration::from_secs(15)));
        connector.set_keepalive_retries(Some(3));
        #[cfg(target_os = "linux")]
        connector.set_tcp_user_timeout(Some(Duration::from_secs(30)));
        Ok(Self {
            tls,
            connector,
            connect_timeout,
            proxies: hosts.is_empty().then(Matcher::from_system),
            hosts: hosts
                .iter()
                .map(|(h, ip)| (h.to_ascii_lowercase(), *ip))
                .collect(),
            urls: RwLock::default(),
        })
    }

    /// Sends the request, follows redirects and reads the whole body.
    pub async fn send(
        &self,
        session: &Session,
        call: Call<'_>,
    ) -> (Timing, Result<Reply, Failure>) {
        let Some((target, req)) = self.prepare(&call) else {
            return self.send_fallback(session, call).await;
        };
        let start = Instant::now();
        let mut head_at = None;
        let work = self.follow(session, target, req, &mut head_at);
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
        (timing(start, head_at, &out), out)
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
        if !url.username().is_empty() || url.password().is_some() {
            return None;
        }
        let full: Uri = url.as_str().parse().ok()?;
        if (self.proxies.as_ref()).is_some_and(|p| p.intercept(&full).is_some()) {
            return None;
        }
        let host = url.host_str()?;
        let tls_name = match url.scheme() {
            "http" => None,
            "https" => {
                let bare = host.trim_start_matches('[').trim_end_matches(']');
                Some(ServerName::try_from(bare.to_string()).ok()?)
            }
            _ => return None,
        };
        // `Url` drops the default port, so this is what belongs in the Host header.
        let authority = match url.port() {
            Some(p) => format!("{host}:{p}"),
            None => host.to_string(),
        };
        let connect_to = match self.hosts.get(host) {
            Some(ip) => SocketAddr::new(*ip, url.port_or_known_default()?).to_string(),
            None => authority.clone(),
        };
        let mut target = Target {
            origin: format!("{}://{connect_to}/", url.scheme()).parse().ok()?,
            path: full.path_and_query()?.as_str().to_string(),
            pool_key: format!("{}://{authority}", url.scheme()).into(),
            host: authority,
            tls_name,
            plain_get: Vec::new(),
            url,
        };
        target.plain_get = request_head(&target, &Method::GET, &HeaderMap::new(), None);
        Some(Arc::new(target))
    }

    async fn follow(
        &self,
        session: &Session,
        mut target: Arc<Target>,
        mut req: Outgoing,
        head_at: &mut Option<Instant>,
    ) -> Result<Reply, Failure> {
        let mut redirects = 0;
        loop {
            let reply = self.exchange(session, &target, &req, head_at).await?;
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
            session.marks.enter(Phase::Wait, Instant::now());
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
                None => return self.hand_over(session, next, req, head_at).await,
            }
        }
    }

    /// The vuser's TLS settings. A vuser resumes its own TLS sessions, not those of others.
    fn tls<'a>(&self, session: &'a Session) -> &'a Arc<ClientConfig> {
        session
            .tls
            .get_or_init(|| Arc::new(tls::with_own_sessions(&self.tls)))
    }

    fn fallback<'a>(&self, session: &'a Session) -> Result<&'a reqwest::Client, Failure> {
        if let Some(c) = session.fallback.get() {
            return Ok(c);
        }
        let mut client = reqwest::Client::builder()
            .tcp_nodelay(true)
            .pool_idle_timeout(IDLE_TIMEOUT)
            .connect_timeout(self.connect_timeout)
            .tls_backend_preconfigured(ClientConfig::clone(self.tls(session)))
            .cookie_provider(session.cookies.clone())
            .user_agent(USER_AGENT);
        if self.proxies.is_none() {
            client = client.no_proxy();
        }
        for (host, ip) in &self.hosts {
            // Port 0: keep the port of the URL.
            client = client.resolve(host, SocketAddr::new(*ip, 0));
        }
        let client = client.build().map_err(failure)?;
        Ok(session.fallback.get_or_init(|| client))
    }

    /// Continues a redirect chain with reqwest, e.g. to a URL that needs a proxy.
    async fn hand_over(
        &self,
        session: &Session,
        url: Url,
        req: Outgoing,
        head_at: &mut Option<Instant>,
    ) -> Result<Reply, Failure> {
        session.marks.unknown();
        let client = self.fallback(session)?;
        let mut r = client.request(req.method, url).headers(req.headers);
        if let Some(b) = req.body {
            r = r.body(b);
        }
        read_reqwest(r, head_at).await
    }

    async fn send_fallback(
        &self,
        session: &Session,
        call: Call<'_>,
    ) -> (Timing, Result<Reply, Failure>) {
        session.marks.unknown();
        let client = match self.fallback(session) {
            Ok(c) => c,
            Err(e) => {
                let never = Timing {
                    start: Instant::now(),
                    total: Duration::ZERO,
                    first_byte: None,
                };
                return (never, Err(e));
            }
        };
        let mut req = client.request(call.method, call.url).timeout(call.timeout);
        for (k, v) in call.headers {
            req = req.header(k.as_str(), v.as_str());
        }
        if let Some(b) = call.body {
            req = req.body(b);
        }
        let start = Instant::now();
        let mut head_at = None;
        let out = read_reqwest(req, &mut head_at).await;
        (timing(start, head_at, &out), out)
    }

    /// One request and its complete response, without redirects.
    async fn exchange(
        &self,
        session: &Session,
        target: &Target,
        req: &Outgoing,
        head_at: &mut Option<Instant>,
    ) -> Result<Reply, Failure> {
        // Only the last response of a redirect chain counts.
        *head_at = None;
        let mut conn = match session.checkout(&target.pool_key) {
            Some(c) => c,
            None => self.connect(session, target).await?,
        };
        // A Cookie header in the script replaces the stored cookies.
        let cookie = match req.headers.contains_key(header::COOKIE) {
            true => None,
            false => session.cookies.cookies(&target.url),
        };
        let built;
        let head = if let Some(c) = cookie {
            let mut headers = req.headers.clone();
            headers.insert(header::COOKIE, c);
            built = request_head(target, &req.method, &headers, req.body.as_deref());
            &built
        } else if req.method == Method::GET && req.headers.is_empty() && req.body.is_none() {
            &target.plain_get
        } else {
            built = request_head(target, &req.method, &req.headers, req.body.as_deref());
            &built
        };
        let body = req.body.as_deref().unwrap_or_default();
        let (reply, reusable) = conn
            .exchange(head, body, req.method == Method::HEAD, head_at)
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
        session.cookies.store(&reply, &target.url);
        if reusable {
            session.release(&target.pool_key, conn);
        }
        Ok(reply)
    }

    async fn connect(&self, session: &Session, target: &Target) -> Result<Conn, Failure> {
        let failure = |kind, reason: String| Failure {
            kind,
            detail: format!(
                "error sending request for url ({}): client error (Connect): {reason}",
                target.url
            ),
        };
        let mut connector = self.connector.clone();
        let open = async {
            let dial = connector.call(target.origin.clone());
            let now = Instant::now();
            let dialed = if target.is_address() {
                session.marks.enter(Phase::Tcp, now);
                dial.await
            } else {
                resolve::timed(session.marks.enter_dns(now), dial).await
            };
            let tcp = dialed.map_err(|e| {
                let kind = if timed_out(&e) {
                    "timeout"
                } else {
                    "connection failed"
                };
                failure(kind, chain(&e))
            })?;
            let tcp = tcp.into_inner();
            let Some(name) = &target.tls_name else {
                return Ok(Stream::Plain(tcp));
            };
            session.marks.enter(Phase::Tls, Instant::now());
            TlsConnector::from(self.tls(session).clone())
                .connect(name.clone(), tcp)
                .await
                .map(|s| Stream::Tls(Box::new(s)))
                .map_err(|e| failure("connection failed", chain(&e)))
        };
        // The connector's own timeout covers neither name resolution nor the TLS
        // handshake; this one does.
        let stream = tokio::time::timeout(self.connect_timeout, open)
            .await
            .map_err(|_| failure("timeout", "operation timed out".into()))??;
        let now = Instant::now();
        session.marks.enter(Phase::Wait, now);
        Ok(Conn {
            stream,
            idle_since: now,
        })
    }
}

impl Target {
    /// Whether the host is an IP address, so that there is no name to look up.
    fn is_address(&self) -> bool {
        let host = self.origin.host().unwrap_or_default();
        let bare = host.trim_start_matches('[').trim_end_matches(']');
        bare.parse::<IpAddr>().is_ok()
    }
}

impl Session {
    /// Takes the idle connection to a server, if it is still open.
    fn checkout(&self, key: &str) -> Option<Conn> {
        let mut idle = lock(&self.idle);
        let i = idle.iter().position(|(k, _)| **k == *key)?;
        let (_, mut conn) = idle.swap_remove(i);
        (conn.idle_since.elapsed() < IDLE_TIMEOUT && conn.is_open()).then_some(conn)
    }

    fn release(&self, key: &Arc<str>, mut conn: Conn) {
        let now = Instant::now();
        conn.idle_since = now;
        let mut idle = lock(&self.idle);
        idle.retain(|(_, c)| now - c.idle_since < IDLE_TIMEOUT);
        idle.push((key.clone(), conn));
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

enum Stream {
    Plain(TcpStream),
    Tls(Box<TlsStream<TcpStream>>),
}

/// An open connection.
struct Conn {
    stream: Stream,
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
        head_at: &mut Option<Instant>,
    ) -> Result<(Reply, bool), Broken> {
        let mut out = [IoSlice::new(head), IoSlice::new(body)];
        let mut out = &mut out[..];
        let mut decoder = Decoder::new(head_request);
        let mut write_error = None;
        // TLS keeps encrypted data that the socket did not take yet.
        let mut unflushed = matches!(self.stream, Stream::Tls(_));
        let done = poll_fn(|cx| loop {
            let mut progress = false;
            if !out.is_empty() {
                match self.stream.poll_send(cx, out) {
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
            if unflushed && out.is_empty() && write_error.is_none() {
                if let Poll::Ready(r) = self.stream.poll_flush(cx) {
                    unflushed = false;
                    write_error = r.err();
                }
            }
            match self.poll_receive(cx, &mut decoder) {
                Poll::Ready(Ok(true)) => return Poll::Ready(Ok(())),
                Poll::Ready(Ok(false)) => {
                    progress = true;
                    if head_at.is_none() && decoder.head_done() {
                        *head_at = Some(Instant::now());
                    }
                }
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
                let reusable =
                    decoder.keep_alive() && out.is_empty() && !unflushed && write_error.is_none();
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
            ready!(self.stream.poll_receive(cx, &mut buf))?;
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
    fn is_open(&mut self) -> bool {
        match &mut self.stream {
            Stream::Plain(s) => {
                matches!(s.try_read(&mut [0; 1]), Err(e) if e.kind() == ErrorKind::WouldBlock)
            }
            // Has to go through TLS: servers send session tickets at any time.
            Stream::Tls(s) => {
                let mut cx = Context::from_waker(Waker::noop());
                Pin::new(s)
                    .poll_read(&mut cx, &mut ReadBuf::new(&mut [0; 1]))
                    .is_pending()
            }
        }
    }
}

impl Stream {
    fn poll_send(&mut self, cx: &mut Context<'_>, out: &[IoSlice]) -> Poll<std::io::Result<usize>> {
        fn send<S: AsyncWrite + Unpin>(
            s: &mut S,
            cx: &mut Context<'_>,
            out: &[IoSlice],
        ) -> Poll<std::io::Result<usize>> {
            // Requests without a body are a single buffer, which a plain send handles a
            // little faster.
            match out {
                [one] => Pin::new(s).poll_write(cx, one),
                [one, rest] if rest.is_empty() => Pin::new(s).poll_write(cx, one),
                many => Pin::new(s).poll_write_vectored(cx, many),
            }
        }
        match self {
            Self::Plain(s) => send(s, cx, out),
            Self::Tls(s) => send(s, cx, out),
        }
    }

    fn poll_flush(&mut self, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match self {
            Self::Plain(s) => Pin::new(s).poll_flush(cx),
            Self::Tls(s) => Pin::new(s).poll_flush(cx),
        }
    }

    fn poll_receive(
        &mut self,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        match self {
            Self::Plain(s) => Pin::new(s).poll_read(cx, buf),
            Self::Tls(s) => Pin::new(s).poll_read(cx, buf),
        }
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

/// `head_at` is only set if the body arrived separately from the headers.
fn timing(start: Instant, head_at: Option<Instant>, out: &Result<Reply, Failure>) -> Timing {
    let total = start.elapsed();
    Timing {
        start,
        total,
        first_byte: match head_at {
            Some(t) => Some(t - start),
            None => out.is_ok().then_some(total),
        },
    }
}

async fn read_reqwest(
    req: reqwest::RequestBuilder,
    head_at: &mut Option<Instant>,
) -> Result<Reply, Failure> {
    *head_at = None;
    let read = async {
        let mut resp = req.send().await?;
        *head_at = Some(Instant::now());
        let status = resp.status().as_u16();
        let headers = std::mem::take(resp.headers_mut());
        Ok(Reply::from_parts(status, &headers, &resp.bytes().await?))
    };
    read.await.map_err(failure)
}

fn failure(e: reqwest::Error) -> Failure {
    Failure {
        kind: classify(&e),
        detail: chain(&e),
    }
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
