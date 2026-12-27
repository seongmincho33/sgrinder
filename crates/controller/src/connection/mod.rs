//! Connection check: is a server well connected, seen from where the agents are?
//!
//! Each chosen agent walks to one address a step at a time (name, port, encryption,
//! answer, content), and the first step that fails is where the problem is. Then it tries
//! a few more times with new connections, since one success says little about a connection
//! that drops now and then. Rules:
//! - it is no load: one GET at a time and at most two a second from each agent;
//! - it never runs during a load test and gives way when one starts;
//! - what can't be known is said so. Silence can be a firewall or a computer that is off.

mod judge;
pub mod look;

pub use judge::{Steady, Verdict};

use crate::assistant::store::write_private;
use crate::discovery::net::is_loopback;
use crate::now_ms;
use crate::protocol::ToAgent;
use crate::security::{ready_agents, suggestions, Place};
use crate::server::App;
use axum::extract::{Path as UrlPath, State as Shared};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

/// Tries of a normal check, and the longer watches that can be asked for.
pub const QUICK: u32 = 20;
const TRIES: [u32; 3] = [QUICK, 60, 300];
/// Agents that check together. More would no longer be a light touch.
const MAX_AGENTS: usize = 4;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CheckRequest {
    pub check_id: String,
    pub url: String,
    /// Connect to this address instead of looking up the name.
    pub ip: Option<IpAddr>,
    /// Text that the right page contains.
    pub expect: Option<String>,
    pub tries: u32,
}

/// The steps in the order a request takes them.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd)]
#[serde(rename_all = "snake_case")]
pub enum Step {
    Name,
    Port,
    Encryption,
    Answer,
    Content,
}

impl Step {
    pub const ALL: [Self; 5] = [
        Self::Name,
        Self::Port,
        Self::Encryption,
        Self::Answer,
        Self::Content,
    ];
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum State {
    Ok,
    /// Works, but something is worth a look.
    Warn,
    /// The way ends here.
    Fail,
    /// Can't be told by a program.
    Unknown,
    /// Not needed for this address.
    Skipped,
    /// An earlier step failed.
    NotReached,
}

/// What happened at a step. The web UI has an explanation and a question to ask for each.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum Code {
    Ok,
    NotReached,
    // Name
    /// The address is an IP, so there is no name to look up.
    Literal,
    /// A person said which IP to use.
    Pinned,
    NoName,
    /// No name server answered.
    DnsDown,
    // Port
    Refused,
    Silent,
    Unreachable,
    /// Only some of the addresses behind the name can be reached.
    SomeDead,
    // Encryption
    /// `http://`: not encrypted.
    Plain,
    NotTls,
    TlsFailed,
    CertDates,
    CertName,
    CertUntrusted,
    CertExpiring,
    /// The agent has no list of trusted authorities.
    CertUnknown,
    // Answer
    NeedsLogin,
    NoPage,
    TooMany,
    ServerError,
    /// 502, 503 or 504: the front server answers for one behind it.
    Gateway,
    NeedsHttps,
    NotHttp,
    Loop,
    NoReply,
    /// The connection ended before the whole answer was there.
    Cut,
    // Content
    TextFound,
    TextMissing,
    TextUnknown,
    Empty,
    DefaultPage,
    ErrorPage,
    /// Something came. Whether it is the right thing, only a person knows.
    Look,
}

impl Code {
    pub fn state(self) -> State {
        match self {
            Self::Ok | Self::TextFound => State::Ok,
            Self::NotReached => State::NotReached,
            Self::Literal | Self::Pinned | Self::Plain => State::Skipped,
            Self::CertUnknown | Self::TextUnknown | Self::Look => State::Unknown,
            Self::SomeDead
            | Self::CertExpiring
            | Self::NeedsLogin
            | Self::NoPage
            | Self::TooMany
            | Self::Empty
            | Self::DefaultPage
            | Self::ErrorPage => State::Warn,
            _ => State::Fail,
        }
    }

    /// The tries go through this too, so they can tell whether it always happens.
    fn repeats(self) -> bool {
        matches!(
            self,
            Self::NoName
                | Self::DnsDown
                | Self::Refused
                | Self::Silent
                | Self::Unreachable
                | Self::NotTls
                | Self::TlsFailed
                | Self::ServerError
                | Self::Gateway
                | Self::NotHttp
                | Self::NoReply
                | Self::Cut
        )
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Stage {
    pub step: Step,
    pub state: State,
    pub code: Code,
    pub ms: Option<f64>,
    /// What the system said, for experts.
    pub detail: Option<String>,
}

impl Stage {
    fn new(step: Step, code: Code) -> Self {
        Self {
            step,
            state: code.state(),
            code,
            ms: None,
            detail: None,
        }
    }
}

/// The server sent the visitor on.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Hop {
    pub from: String,
    pub status: u16,
    pub to: String,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Note {
    /// Inside a container, `localhost` is the container itself, and the computer that runs
    /// Docker can't be reached.
    LocalhostInDocker,
    /// `localhost` was taken as the computer that runs Docker.
    DockerHost,
    /// Docker Desktop passes connections on, so some of what is seen is about Docker.
    DockerBetween,
}

/// Facts for experts.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Seen {
    /// Addresses of the name, each with how its port answered.
    pub addresses: Vec<(IpAddr, Option<Code>)>,
    /// The one that was used.
    pub address: Option<IpAddr>,
    /// The agent's own address on this way. `None` in a container, where it means nothing
    /// to others.
    pub from: Option<IpAddr>,
    pub tls_version: Option<String>,
    /// First and last second of the certificate, in Unix time.
    pub certificate: Option<(i64, i64)>,
    pub status: Option<u16>,
    pub server: Option<String>,
    pub content_type: Option<String>,
    pub title: Option<String>,
    /// How an answer without a title begins.
    pub text: Option<String>,
    /// A second request on the same connection worked.
    pub keeps_open: Option<bool>,
}

/// The walk to the server: complete once all steps are there.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Path {
    /// Where it ended up after `hops`, without the query.
    pub url: String,
    pub hops: Vec<Hop>,
    pub stages: Vec<Stage>,
    pub place: Option<Place>,
    pub notes: Vec<Note>,
    pub seen: Seen,
}

/// One more try with a new connection.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Try {
    pub at_ms: u64,
    pub address: Option<IpAddr>,
    pub name_ms: Option<f64>,
    pub connect_ms: Option<f64>,
    pub tls_ms: Option<f64>,
    /// From sending the request to the first of the answer.
    pub reply_ms: Option<f64>,
    pub total_ms: f64,
    pub status: Option<u16>,
    /// `None`: worked.
    pub code: Option<Code>,
    /// Packets the agent had to send again. `None`: can't be seen there.
    pub resent: Option<u32>,
    /// Round trip on the network, from the operating system.
    pub rtt_ms: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    Path(Box<Path>),
    Try(Try),
    Done { error: Option<String> },
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Running,
    Done,
    /// No agent got to see anything.
    Failed,
}

/// What one agent sees.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct View {
    agent_id: String,
    agent: String,
    running: bool,
    /// Why it ended early.
    error: Option<String>,
    path: Option<Path>,
    tries: Vec<Try>,
    /// `None` until something can be said.
    #[serde(default)]
    verdict: Option<Verdict>,
    #[serde(default)]
    steady: Option<Steady>,
}

impl View {
    fn end(&mut self, error: Option<String>) {
        self.running = false;
        self.error = error;
        self.judge();
    }

    fn judge(&mut self) {
        self.steady = judge::steady(&self.tries);
        self.verdict = match &self.path {
            Some(p) if !self.running => judge::verdict(p, self.steady.as_ref()),
            _ => None,
        };
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ConnectionCheck {
    /// Time and a counter, so that ids sort from old to new.
    id: String,
    url: String,
    ip: Option<IpAddr>,
    expect: Option<String>,
    /// Tries that were asked for.
    tries: u32,
    status: Status,
    started_at_unix_ms: u64,
    finished_at_unix_ms: Option<u64>,
    views: Vec<View>,
}

impl ConnectionCheck {
    /// Ends the check once no agent is at it any more.
    fn settle(&mut self) -> bool {
        if self.status != Status::Running || self.views.iter().any(|v| v.running) {
            return false;
        }
        let saw = self.views.iter().any(|v| v.verdict.is_some());
        self.status = if saw { Status::Done } else { Status::Failed };
        self.finished_at_unix_ms = Some(now_ms());
        true
    }

    fn end_all(&mut self, why: Option<&str>) {
        for v in self.views.iter_mut().filter(|v| v.running) {
            v.end(why.map(str::to_string));
        }
    }

    fn summary(&self) -> Value {
        let worst = self.views.iter().filter_map(|v| v.verdict).max();
        let same = self.views.iter().all(|v| v.verdict == worst);
        json!({
            "id": self.id, "url": without_query(&self.url), "status": self.status,
            "started_at_unix_ms": self.started_at_unix_ms,
            "agents": self.views.iter().map(|v| &v.agent).collect::<Vec<_>>(),
            "error": self.views.iter().find_map(|v| v.error.as_ref()),
            "verdict": worst,
            "agents_differ": !same,
        })
    }
}

fn without_query(url: &str) -> &str {
    url.split('?').next().unwrap_or(url)
}

/// All checks, kept in `connection/` of the data folder.
pub struct Checks {
    inner: Mutex<Inner>,
    dir: Option<PathBuf>,
}

#[derive(Default)]
struct Inner {
    checks: BTreeMap<String, ConnectionCheck>,
    seq: u64,
}

impl Inner {
    fn running(&mut self) -> Option<&mut ConnectionCheck> {
        self.checks
            .values_mut()
            .find(|c| c.status == Status::Running)
    }
}

impl Checks {
    pub(crate) fn open(data_dir: Option<&std::path::Path>) -> Self {
        let dir = data_dir.map(|d| d.join("connection"));
        if let Some(d) = &dir {
            let _ = std::fs::create_dir_all(d);
        }
        let out = Self {
            inner: Mutex::default(),
            dir,
        };
        let files = out.dir.iter().filter_map(|d| std::fs::read_dir(d).ok());
        for f in files.flat_map(|d| d.flatten()) {
            if f.path().extension().is_none_or(|e| e != "json") {
                continue;
            }
            let read = std::fs::read(f.path()).ok();
            match read.and_then(|b| serde_json::from_slice::<ConnectionCheck>(&b).ok()) {
                Some(mut c) => {
                    c.end_all(Some("Interrupted because the controller restarted"));
                    if c.settle() {
                        out.save(&c);
                    }
                    out.lock().checks.insert(c.id.clone(), c);
                }
                None => eprintln!("cannot read {}", f.path().display()),
            }
        }
        out
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn save(&self, c: &ConnectionCheck) {
        let Some(dir) = &self.dir else { return };
        let path = dir.join(format!("{}.json", c.id));
        let res = serde_json::to_vec(c)
            .map_err(anyhow::Error::from)
            .and_then(|b| write_private(&path, &b));
        if let Err(e) = res {
            eprintln!("cannot save {}: {e}", path.display());
        }
    }

    pub(crate) fn on_event(&self, agent_id: &str, check_id: &str, event: Event) {
        let mut st = self.lock();
        let Some(c) = st.checks.get_mut(check_id) else {
            return;
        };
        let limit = c.tries as usize;
        let view = c.views.iter_mut();
        let Some(v) = view
            .into_iter()
            .find(|v| v.running && v.agent_id == agent_id)
        else {
            return;
        };
        match event {
            Event::Path(p) => v.path = Some(*p),
            Event::Try(t) if v.tries.len() < limit => {
                v.tries.push(t);
                v.judge();
            }
            Event::Try(_) => {}
            Event::Done { error } => v.end(error),
        }
        if c.settle() {
            self.save(c);
        }
    }

    pub(crate) fn agent_gone(&self, agent_id: &str) {
        let mut st = self.lock();
        let Some(c) = st.running() else { return };
        let views = c.views.iter_mut();
        for v in views.filter(|v| v.running && v.agent_id == agent_id) {
            v.end(Some("The agent disconnected".into()));
        }
        if c.settle() {
            self.save(c);
        }
    }
}

/// Ends the running check, or only the one named. What was seen until then is kept.
fn stop(app: &App, id: Option<&str>, why: Option<&str>) {
    let mut st = app.connection.lock();
    let Some(c) = st.running().filter(|c| id.is_none_or(|id| c.id == id)) else {
        return;
    };
    let agents: Vec<String> = c
        .views
        .iter()
        .filter(|v| v.running)
        .map(|v| v.agent_id.clone())
        .collect();
    c.end_all(why);
    c.settle();
    app.connection.save(c);
    let check_id = c.id.clone();
    drop(st);
    for a in agents {
        let check_id = check_id.clone();
        app.send_to_agent(&a, ToAgent::CancelConnection { check_id });
    }
}

/// Ends a running check because a load test starts.
pub(crate) fn make_way(app: &App) {
    let why = "Stopped so that it doesn't disturb a load test that started. Check again later";
    stop(app, None, Some(why));
}

/// An address as people type it. Without a scheme, names on the internet without a port get HTTPS as in
/// a browser, and everything else HTTP.
fn typed(address: &str) -> Result<Url, &'static str> {
    let bad = "Enter a web address such as https://shop.example.com or 192.168.0.7:8080";
    let a = address.trim();
    let full = if a.contains("://") {
        a.to_string()
    } else {
        let host = a.split(['/', '?', '#']).next().unwrap_or_default();
        let last = host.rsplit_once('.').map_or("", |(_, l)| l);
        let private = [
            "local",
            "internal",
            "lan",
            "home",
            "corp",
            "test",
            "localhost",
        ];
        let public = last.len() > 1
            && last.bytes().all(|b| b.is_ascii_alphabetic())
            && !private.contains(&last.to_ascii_lowercase().as_str());
        let https = public || host.ends_with(":443") || host.ends_with(":8443");
        format!("{}://{a}", if https { "https" } else { "http" })
    };
    let mut u = Url::parse(&full).map_err(|_| bad)?;
    if !matches!(u.scheme(), "http" | "https") || u.host_str().is_none_or(str::is_empty) {
        return Err(bad);
    }
    // Never sent, so they must not be kept either.
    let _ = u.set_username("");
    let _ = u.set_password(None);
    u.set_fragment(None);
    Ok(u)
}

/// For the AI tools, which can only read: one check, or the latest ones.
pub fn for_tool(app: &App, id: Option<&str>) -> Result<Value, String> {
    let st = app.connection.lock();
    let Some(id) = id else {
        let list = st.checks.values().rev().take(20);
        return Ok(json!(list
            .map(ConnectionCheck::summary)
            .collect::<Vec<_>>()));
    };
    let c = st.checks.get(id).ok_or(NOT_FOUND)?;
    let mut v = c.summary();
    v["views"] = c
        .views
        .iter()
        .map(|v| {
            let mut path = json!(v.path);
            // Written by the server, and of no use for the diagnosis.
            if let Some(seen) = path["seen"].as_object_mut() {
                seen.remove("text");
            }
            json!({ "agent": v.agent, "verdict": v.verdict, "error": v.error, "path": path, "steady": v.steady })
        })
        .collect();
    v["note"] = json!("Seen from each agent, which may differ from what other computers see. localhost is a different computer for each agent. A few tries can miss rare problems");
    Ok(v)
}

// ── HTTP API ───────────────────────────────────────────────────────────

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/connection", get(list_checks).post(post_check))
        .route("/api/connection/options", get(get_options))
        .route("/api/connection/{id}", get(get_check).delete(delete_check))
        .route("/api/connection/{id}/stop", post(post_stop))
}

fn bad(status: StatusCode, msg: &str) -> Response {
    (status, Json(json!({ "error": msg }))).into_response()
}

const NOT_FOUND: &str = "Connection check not found";

async fn list_checks(Shared(app): Shared<Arc<App>>) -> Json<Value> {
    let st = app.connection.lock();
    let list = st.checks.values().rev().map(ConnectionCheck::summary);
    Json(list.collect())
}

async fn get_check(Shared(app): Shared<Arc<App>>, UrlPath(id): UrlPath<String>) -> Response {
    match app.connection.lock().checks.get(&id) {
        Some(c) => Json(c).into_response(),
        None => bad(StatusCode::NOT_FOUND, NOT_FOUND),
    }
}

async fn post_stop(Shared(app): Shared<Arc<App>>, UrlPath(id): UrlPath<String>) -> StatusCode {
    stop(&app, Some(&id), None);
    StatusCode::NO_CONTENT
}

async fn delete_check(Shared(app): Shared<Arc<App>>, UrlPath(id): UrlPath<String>) -> Response {
    let mut st = app.connection.lock();
    match st.checks.get(&id) {
        None => bad(StatusCode::NOT_FOUND, NOT_FOUND),
        Some(c) if c.status == Status::Running => {
            bad(StatusCode::CONFLICT, "Wait until the check has ended")
        }
        Some(_) => {
            st.checks.remove(&id);
            if let Some(d) = &app.connection.dir {
                let _ = std::fs::remove_file(d.join(format!("{id}.json")));
            }
            StatusCode::NO_CONTENT.into_response()
        }
    }
}

/// What the form offers: servers of recent tests, and who can check right now.
async fn get_options(Shared(app): Shared<Arc<App>>) -> Json<Value> {
    let agents = ready_agents(&app, |id| app.discovery.can_connect(id)).await;
    Json(json!({
        "servers": suggestions(&app, None),
        "agents": agents.iter().map(|(id, name)| json!({
            "id": id,
            "name": name,
            "localhost": app.discovery.localhost_is_computer(id),
        })).collect::<Vec<_>>(),
        "max_agents": MAX_AGENTS,
        "load_test_running": app.idle(|idle| !idle),
    }))
}

#[derive(Deserialize)]
struct CheckBody {
    address: String,
    /// Connect to this IP instead of looking up the name.
    #[serde(default)]
    ip: Option<String>,
    /// Empty: all that can, up to `MAX_AGENTS`.
    #[serde(default)]
    agent_ids: Vec<String>,
    #[serde(default)]
    expect: Option<String>,
    #[serde(default)]
    tries: Option<u32>,
}

async fn post_check(Shared(app): Shared<Arc<App>>, Json(b): Json<CheckBody>) -> Response {
    let url = match typed(&b.address) {
        Ok(u) => u,
        Err(why) => return bad(StatusCode::BAD_REQUEST, why),
    };
    let ip = match b.ip.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        None => None,
        Some(s) => match s.parse::<IpAddr>() {
            Ok(ip) => Some(ip),
            Err(_) => return bad(StatusCode::BAD_REQUEST, "The IP address is not valid"),
        },
    };
    let on_localhost = match ip {
        Some(ip) => is_loopback(&ip.to_string()),
        None => url.host_str().is_some_and(is_loopback),
    };
    let url = String::from(url);
    let tries = b.tries.unwrap_or(QUICK);
    if !TRIES.contains(&tries) {
        return bad(
            StatusCode::BAD_REQUEST,
            "The number of tries must be 20, 60 or 300",
        );
    }
    let expect = b
        .expect
        .map(|s| s.trim().chars().take(200).collect::<String>());
    let expect = expect.filter(|s| !s.is_empty());
    let mut agents = ready_agents(&app, |id| app.discovery.can_connect(id)).await;
    if !b.agent_ids.is_empty() {
        agents.retain(|a| b.agent_ids.contains(&a.0));
    } else if on_localhost {
        // An agent in a container has a localhost of its own.
        let real = |a: &(String, String)| app.discovery.localhost_is_computer(&a.0);
        if agents.iter().any(real) {
            agents.retain(real);
        }
    }
    agents.truncate(MAX_AGENTS);

    // Together with the look at the tests, so that a test starting right now either is seen
    // here or finds this check and ends it.
    let made = app.idle(|idle| {
        if !idle {
            return Err("A load test is running. Check the connection after it ends so the measurements aren't disturbed");
        }
        if agents.is_empty() {
            return Err("No agent can check the connection right now (it must be connected, idle and up to date)");
        }
        let mut st = app.connection.lock();
        if st.running().is_some() {
            return Err("A connection check is already running");
        }
        st.seq += 1;
        let c = ConnectionCheck {
            id: format!("{}-{}", now_ms(), st.seq),
            url,
            ip,
            expect,
            tries,
            status: Status::Running,
            started_at_unix_ms: now_ms(),
            finished_at_unix_ms: None,
            views: agents
                .into_iter()
                .map(|(agent_id, agent)| View {
                    agent_id,
                    agent,
                    running: true,
                    error: None,
                    path: None,
                    tries: vec![],
                    verdict: None,
                    steady: None,
                })
                .collect(),
        };
        st.checks.insert(c.id.clone(), c.clone());
        app.connection.save(&c);
        Ok(c)
    });
    let c = match made {
        Ok(c) => c,
        Err(why) => return bad(StatusCode::CONFLICT, why),
    };
    for v in &c.views {
        let request = CheckRequest {
            check_id: c.id.clone(),
            url: c.url.clone(),
            ip: c.ip,
            expect: c.expect.clone(),
            tries: c.tries,
        };
        if !app.send_to_agent(&v.agent_id, ToAgent::CheckConnection { request }) {
            app.connection.agent_gone(&v.agent_id);
        }
    }
    let (app, id) = (app.clone(), c.id.clone());
    tokio::spawn(async move {
        let limit = look::PATH_LIMIT + look::tries_limit(tries) + Duration::from_secs(10);
        tokio::time::sleep(limit).await;
        stop(&app, Some(&id), Some("The agent didn't respond in time"));
    });
    Json(c).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_addresses() {
        let t = |a: &str| typed(a).map(String::from);
        for (a, want) in [
            (" 192.168.0.7:8080 ", "http://192.168.0.7:8080/"),
            ("example.com/a?b=1#c", "https://example.com/a?b=1"),
            ("example.com:8080", "http://example.com:8080/"),
            ("shop:3000", "http://shop:3000/"),
            ("shop.internal", "http://shop.internal/"),
            ("10.0.0.7:8443", "https://10.0.0.7:8443/"),
            ("http://me:pw@example.com", "http://example.com/"),
        ] {
            assert_eq!(t(a).as_deref(), Ok(want), "{a}");
        }
        for a in ["", "http://", "ftp://a.test", "a b"] {
            assert!(t(a).is_err(), "{a}");
        }
    }
}
