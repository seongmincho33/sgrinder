//! `sgrinder serve`: the controller. Serves the web UI and the control API
//! (see `web/README.md`), accepts agent connections on the same port, distributes
//! tests to agents, and merges their statistics.

use crate::api::*;
use crate::now_ms;
use crate::protocol::{ToAgent, ToController, WireOptions, PROTOCOL_VERSION};
use crate::scripts::ScriptStore;
use anyhow::{bail, Context, Result};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use sgrinder_engine::options::StepRamp;
use sgrinder_engine::phases::{heat_row_ms, heat_rows};
use sgrinder_engine::runner::CancelToken;
use sgrinder_engine::script::{data_file_names, ScriptEnv};
use sgrinder_engine::stats::{push_samples, wire, ErrorSample, Interval, Metric};
use sgrinder_engine::{parse_duration, script::read_options, Options};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, mpsc};
use tower_http::services::{ServeDir, ServeFile};

pub struct ServeConfig {
    pub listen: SocketAddr,
    /// Built web UI (`web/dist`). Without it only the API is served.
    pub web_dir: Option<PathBuf>,
    /// Where scripts and finished tests are kept. Without it everything is in memory.
    pub data_dir: Option<PathBuf>,
    /// Every new agent must be approved in the UI before it gets work, even with the key.
    pub require_approval: bool,
    /// Agents that show this key are trusted. Default: the key in `agent_key_file`.
    pub agent_key: Option<String>,
    /// Where the key is kept (created if missing). Default: `agent.key` in `data_dir`.
    pub agent_key_file: Option<PathBuf>,
    /// Host names the controller answers to besides local ones (see `guard`).
    pub allowed_hosts: Vec<String>,
    /// An agent that sends nothing for this long is treated as gone.
    pub agent_timeout: Duration,
}

impl Default for ServeConfig {
    fn default() -> Self {
        Self {
            listen: SocketAddr::from(([127, 0, 0, 1], 7777)),
            web_dir: None,
            data_dir: None,
            require_approval: false,
            agent_key: None,
            agent_key_file: None,
            allowed_hosts: Vec::new(),
            agent_timeout: Duration::from_secs(30),
        }
    }
}

/// A schedule missed by less than this (a quick restart) still runs.
const SCHEDULE_GRACE_MS: u64 = 60_000;
/// Time agents get to reconnect after a restart before a scheduled test starts.
const RECONNECT_MS: u64 = 15_000;
/// Longest wait for a script's top-level code. The engine stops Lua code after 2 s.
const LOAD_TIMEOUT: Duration = Duration::from_secs(5);
/// Longest `init` and `run` when a script is validated.
const VALIDATE_TIMEOUT: Duration = Duration::from_secs(30);

/// Agent monitoring history kept per agent (seconds).
const AGENT_HISTORY: usize = 300;
/// Offline agents disappear from the list after this long.
const OFFLINE_TTL: Duration = Duration::from_secs(300);

pub struct App {
    st: Mutex<St>,
    pub(crate) assistant: crate::assistant::Assistant,
    pub(crate) env: crate::envvars::EnvStore,
    /// How this process reaches its own API (validation runs here, not on an agent).
    pub(crate) own_url: OnceLock<String>,
    pub(crate) discovery: crate::discovery::Discovery,
    pub(crate) mcp: crate::mcp::Mcp,
    pub(crate) security: crate::security::Checks,
    pub(crate) connection: crate::connection::Checks,
    data_dir: Option<PathBuf>,
    require_approval: bool,
    agent_key: Option<String>,
    agent_timeout: Duration,
}

struct St {
    agents: BTreeMap<String, AgentSlot>,
    tests: BTreeMap<String, TestEntry>,
    scripts: ScriptStore,
    seq: u64,
}

struct AgentSlot {
    info: Agent,
    tx: Option<mpsc::UnboundedSender<ToAgent>>,
    /// Connection serial, so a stale socket cannot mark a reconnected agent offline.
    conn: u64,
    /// Random id of the agent process. Approval belongs to it, not to the name, which
    /// anyone could claim.
    instance: String,
    /// Someone turned the approval off, so the agent key does not turn it on again.
    denied: bool,
    history: VecDeque<MonitorSample>,
    since: Instant,
    offline_since: Option<Instant>,
}

struct TestEntry {
    run: TestRun,
    timeline: Vec<Tick>,
    monitors: Vec<MonitorSeries>,
    live: broadcast::Sender<Arc<str>>,
    /// Cancels a scheduled test or stops a running one.
    cancel: CancelToken,
    exec: Option<Exec>,
}

struct AgentResult {
    end_reason: String,
    hard_stopped: bool,
    error: Option<String>,
}

/// When one agent worked on a test.
struct Span {
    from: Instant,
    /// Up to when its measurements have arrived.
    to: Option<Instant>,
}

struct Exec {
    agents: Vec<String>,
    spans: HashMap<String, Span>,
    /// Where counting starts when the first samples are left out.
    counted_from: Option<Instant>,
    start: Instant,
    last_tick: Instant,
    ticks: u64,
    pending: Interval,
    total: Interval,
    active: HashMap<String, u64>,
    done: HashMap<String, AgentResult>,
    seen_errors: HashSet<String>,
    error_samples: Vec<ErrorSample>,
    /// Requests by latency (see `heat_rows`), and when each sample ended.
    heat: Vec<(f64, Vec<(u16, u64)>)>,
    /// Totals of the most recent samples, for the auto-stop check.
    window: VecDeque<Metric>,
    /// Why the controller stopped the test (a report's `end_reason`).
    stopped: Option<&'static str>,
    abort_reason: Option<String>,
}

impl Exec {
    /// Seconds from the first agent's start to the last measurement, and the part of
    /// them that the counted samples cover.
    fn secs(&self, ignore: u64) -> (f64, f64) {
        let from = self.spans.values().map(|s| s.from).min();
        let to = self.spans.values().filter_map(|s| s.to).max();
        let (Some(from), Some(to)) = (from, to) else {
            return (0.0, 0.0);
        };
        let since = |t: Instant| to.saturating_duration_since(t).as_secs_f64();
        let counted = match self.counted_from {
            _ if ignore == 0 => since(from),
            Some(t) => since(t.max(from)),
            None => 0.0,
        };
        (since(from), counted)
    }
}

impl App {
    fn lock(&self) -> MutexGuard<'_, St> {
        self.st.lock().unwrap_or_else(|p| p.into_inner())
    }
}

fn emit(e: &TestEntry, ev: &LiveEvent) {
    if e.live.receiver_count() > 0 {
        if let Ok(s) = serde_json::to_string(ev) {
            let _ = e.live.send(s.into());
        }
    }
}

fn log(e: &mut TestEntry, level: LogLevel, source: &str, message: impl Into<String>) {
    let entry = LogEntry {
        at_unix_ms: now_ms(),
        level,
        source: source.to_string(),
        message: message.into(),
    };
    emit(
        e,
        &LiveEvent::Log {
            entry: entry.clone(),
        },
    );
    e.run.logs.push(entry);
}

fn set_status(e: &mut TestEntry, status: TestStatus, error: Option<String>) {
    e.run.status = status;
    e.run.error = error.clone();
    emit(e, &LiveEvent::Status { status, error });
}

// ── errors ─────────────────────────────────────────────────────────────

pub(crate) struct ApiErr(pub(crate) StatusCode, pub(crate) String);

impl IntoResponse for ApiErr {
    fn into_response(self) -> Response {
        (self.0, Json(serde_json::json!({ "error": self.1 }))).into_response()
    }
}

fn bad(e: impl std::fmt::Display) -> ApiErr {
    ApiErr(StatusCode::BAD_REQUEST, e.to_string())
}
fn not_found(what: &str) -> ApiErr {
    ApiErr(StatusCode::NOT_FOUND, format!("{what} not found"))
}

pub(crate) type ApiResult<T> = Result<T, ApiErr>;

// ── server ─────────────────────────────────────────────────────────────

pub async fn serve(cfg: ServeConfig) -> Result<()> {
    let (router, app) = build(&cfg)?;
    // Housekeeping: drop agents that have been offline for a while.
    {
        let app = app.clone();
        tokio::spawn(async move {
            let mut t = tokio::time::interval(Duration::from_secs(30));
            loop {
                t.tick().await;
                app.lock()
                    .agents
                    .retain(|_, a| a.offline_since.is_none_or(|s| s.elapsed() < OFFLINE_TTL));
            }
        });
    }
    let listener = tokio::net::TcpListener::bind(cfg.listen)
        .await
        .with_context(|| format!("cannot listen on {}", cfg.listen))?;
    let addr = listener.local_addr()?;
    eprintln!("sgrinder controller listening on http://{addr}");
    let _ = app.own_url.set(own_url(addr));
    if cfg.web_dir.is_none() {
        eprintln!("no --web-dir given: serving the API only");
    }
    axum::serve(
        listener,
        router.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(crate::shutdown_signal())
    .await?;
    Ok(())
}

/// Address to reach a listener on `addr` from this machine.
fn own_url(mut addr: SocketAddr) -> String {
    if addr.ip().is_unspecified() {
        addr.set_ip(match addr {
            SocketAddr::V4(_) => std::net::Ipv4Addr::LOCALHOST.into(),
            SocketAddr::V6(_) => std::net::Ipv6Addr::LOCALHOST.into(),
        });
    }
    format!("http://{addr}")
}

/// Builds the router (separate from `serve` for tests).
pub fn build(cfg: &ServeConfig) -> Result<(Router, Arc<App>)> {
    if let Some(d) = &cfg.data_dir {
        std::fs::create_dir_all(d.join("tests"))
            .with_context(|| format!("cannot create {}", d.display()))?;
    }
    let scripts = ScriptStore::open(cfg.data_dir.as_deref())?;
    let (tests, schedules) = load_tests(cfg.data_dir.as_ref());
    let agent_key = match cfg.agent_key.as_deref().map(str::trim) {
        Some(k) if !k.is_empty() => Some(k.to_string()),
        _ => cfg
            .agent_key_file
            .clone()
            .or_else(|| cfg.data_dir.as_ref().map(|d| d.join("agent.key")))
            .map(|f| crate::agent_key::read_or_create(&f))
            .transpose()?,
    };
    let app = Arc::new(App {
        st: Mutex::new(St {
            agents: BTreeMap::new(),
            tests,
            scripts,
            seq: 0,
        }),
        assistant: crate::assistant::Assistant::open(cfg.data_dir.as_deref())?,
        env: crate::envvars::EnvStore::open(cfg.data_dir.as_deref())?,
        own_url: OnceLock::new(),
        discovery: crate::discovery::Discovery::open(cfg.data_dir.as_deref()),
        mcp: crate::mcp::Mcp::open(cfg.data_dir.as_deref()),
        security: crate::security::Checks::open(cfg.data_dir.as_deref()),
        connection: crate::connection::Checks::open(cfg.data_dir.as_deref()),
        data_dir: cfg.data_dir.clone(),
        require_approval: cfg.require_approval,
        agent_key,
        agent_timeout: cfg.agent_timeout,
    });
    for (id, at) in schedules {
        tokio::spawn(resume_schedule(app.clone(), id, at));
    }

    let api = Router::new()
        .route("/api/health", get(|| async { "ok" }))
        .route("/api/tests", get(list_tests).post(create_test))
        .route("/api/tests/delete", post(delete_tests))
        .route("/api/tests/{id}", get(get_test).put(update_test))
        .route("/api/tests/{id}/start", post(start_test))
        .route("/api/tests/{id}/stop", post(stop_test))
        .route("/api/tests/{id}/comment", put(set_comment))
        .route("/api/tests/{id}/baseline", put(set_baseline))
        .route("/api/env", get(get_env).put(put_env))
        .route("/api/tests/{id}/live", get(live))
        .route("/api/scripts", get(list_scripts))
        .route("/api/scripts/file", get(get_script).put(save_script))
        .route("/api/scripts/folder", post(create_folder))
        .route("/api/scripts/delete", post(delete_scripts))
        .route("/api/scripts/revisions", get(script_revisions))
        .route("/api/scripts/validate", post(validate_script))
        .route("/api/agents", get(list_agents))
        .route("/api/agents/connect", get(agent_connect))
        .route("/api/agents/stop", post(stop_agents))
        .route("/api/agents/update", post(update_agents))
        .route("/api/agents/{id}/approved", put(set_approved))
        .route("/api/agents/{id}/monitor", get(agent_monitor))
        .merge(crate::assistant::routes())
        .merge(crate::discovery::routes())
        .merge(crate::mcp::routes())
        .merge(crate::security::routes())
        .merge(crate::connection::routes())
        .merge(crate::practice::routes())
        .with_state(app.clone());

    let router = match &cfg.web_dir {
        Some(dir) => {
            // Single-page app: unknown paths fall back to index.html.
            let index = dir.join("index.html");
            api.fallback_service(ServeDir::new(dir).fallback(ServeFile::new(index)))
        }
        None => api,
    };
    let guard = crate::guard::Guard::new(cfg.listen, &cfg.allowed_hosts);
    let router = router.layer(axum::middleware::from_fn_with_state(
        guard,
        crate::guard::check,
    ));
    Ok((router, app))
}

/// Stored tests, and the ones that are still to start at a set time.
fn load_tests(dir: Option<&PathBuf>) -> (BTreeMap<String, TestEntry>, Vec<(String, u64)>) {
    let mut out = BTreeMap::new();
    let mut schedules = Vec::new();
    let Some(dir) = dir else {
        return (out, schedules);
    };
    let Ok(rd) = std::fs::read_dir(dir.join("tests")) else {
        return (out, schedules);
    };
    for f in rd.flatten() {
        if f.path().extension().is_none_or(|e| e != "json") {
            continue;
        }
        let Ok(bytes) = std::fs::read(f.path()) else {
            continue;
        };
        match serde_json::from_slice::<TestRun>(&bytes) {
            Ok(mut run) => {
                let missed = match (run.status, run.scheduled_at_unix_ms) {
                    (TestStatus::Scheduled, Some(at)) if at + SCHEDULE_GRACE_MS > now_ms() => {
                        schedules.push((run.id.clone(), at));
                        None
                    }
                    (TestStatus::Scheduled, _) => {
                        Some("The controller was not running at the scheduled time")
                    }
                    (TestStatus::Ready, _) => None,
                    (s, _) if s.is_done() => None,
                    // A test that was running when the controller stopped cannot be resumed.
                    _ => Some("Interrupted because the controller restarted"),
                };
                if let Some(why) = missed {
                    run.status = TestStatus::Failed;
                    run.error = Some(why.into());
                    save(dir, &run);
                }
                let timeline = run.report.as_ref().map(|r| r.timeline.clone());
                let monitors = run.report.as_ref().map(|r| r.monitors.clone());
                out.insert(
                    run.id.clone(),
                    TestEntry {
                        timeline: timeline.unwrap_or_default(),
                        monitors: monitors.unwrap_or_default(),
                        live: broadcast::channel(1024).0,
                        cancel: CancelToken::new(),
                        exec: None,
                        run,
                    },
                );
            }
            Err(e) => eprintln!("skipping {}: {e}", f.path().display()),
        }
    }
    (out, schedules)
}

/// Waits for a scheduled test again after a restart.
async fn resume_schedule(app: Arc<App>, id: String, at: u64) {
    let (script, config, cancel) = {
        let st = app.lock();
        let Some(e) = st.tests.get(&id) else { return };
        (e.run.script.clone(), e.run.config.clone(), e.cancel.clone())
    };
    match effective_options(&script, &config).await {
        Ok(opts) => {
            let at = at.max(now_ms() + RECONNECT_MS);
            drive(app, id, opts, Some(at), cancel).await
        }
        Err(err) => {
            let mut st = app.lock();
            if let Some(e) = st.tests.get_mut(&id) {
                set_status(e, TestStatus::Failed, Some(format!("{err:#}")));
                persist(&app, &e.run);
            }
        }
    }
}

fn persist(app: &App, run: &TestRun) {
    if let Some(dir) = &app.data_dir {
        save(dir, run);
    }
}

fn save(dir: &std::path::Path, run: &TestRun) {
    let path = dir.join("tests").join(format!("{}.json", run.id));
    let res = serde_json::to_vec(run)
        .map_err(anyhow::Error::from)
        .and_then(|b| crate::assistant::store::write_private(&path, &b));
    if let Err(e) = res {
        eprintln!("cannot save {}: {e}", path.display());
    }
}

// ── tests API ──────────────────────────────────────────────────────────

#[derive(Deserialize)]
pub(crate) struct ListQuery {
    pub(crate) q: Option<String>,
    pub(crate) tag: Option<String>,
    pub(crate) filter: Option<String>,
    /// Only tests of this script (for trends and comparison).
    #[serde(default)]
    pub(crate) script: Option<String>,
    pub(crate) page: Option<usize>,
    pub(crate) size: Option<usize>,
}

pub(crate) async fn list_tests(
    State(app): State<Arc<App>>,
    Query(q): Query<ListQuery>,
) -> Json<TestListPage> {
    let st = app.lock();
    let mut all: Vec<&TestRun> = st.tests.values().map(|e| &e.run).collect();
    all.sort_by_key(|r| std::cmp::Reverse(r.created_at_unix_ms));
    let tags: Vec<String> = all
        .iter()
        .flat_map(|r| r.tags.iter().cloned())
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect();
    let text =
        q.q.as_deref()
            .map(|s| s.trim().to_lowercase())
            .unwrap_or_default();
    let filtered: Vec<&TestRun> = all
        .into_iter()
        .filter(|r| {
            if let Some(t) = q.tag.as_deref().filter(|t| !t.is_empty()) {
                if !r.tags.iter().any(|x| x == t) {
                    return false;
                }
            }
            match q.filter.as_deref() {
                Some("running") if !r.status.is_active() => return false,
                Some("scheduled") if r.status != TestStatus::Scheduled => return false,
                Some("ready") if r.status != TestStatus::Ready => return false,
                Some("done") if r.report.is_none() => return false,
                _ => {}
            }
            if let Some(sp) = q.script.as_deref().filter(|s| !s.is_empty()) {
                if r.config.script_path != sp {
                    return false;
                }
            }
            text.is_empty()
                || format!("{} {} {}", r.name, r.description, r.config.script_path)
                    .to_lowercase()
                    .contains(&text)
        })
        .collect();
    let size = q.size.unwrap_or(20).clamp(1, 500);
    let page = q.page.unwrap_or(0);
    Json(TestListPage {
        total: filtered.len(),
        items: filtered
            .iter()
            .skip(page * size)
            .take(size)
            .map(|r| TestRunSummary::from(*r))
            .collect(),
        tags,
    })
}

pub(crate) async fn get_test(
    State(app): State<Arc<App>>,
    Path(id): Path<String>,
) -> ApiResult<Json<TestRun>> {
    let st = app.lock();
    let e = st.tests.get(&id).ok_or_else(|| not_found("Test"))?;
    Ok(Json(e.run.clone()))
}

/// Reads a script's options. This runs the script's top-level code, so it happens on a
/// thread of its own and never while the controller's state is locked.
pub(crate) async fn script_options(script: &str) -> Result<Options> {
    let script = script.to_string();
    let read = tokio::task::spawn_blocking(move || read_options(&script, "@script"));
    match tokio::time::timeout(LOAD_TIMEOUT, read).await {
        Ok(r) => r?,
        Err(_) => bail!("the script takes too long to load"),
    }
}

/// Merges the script's options with the test configuration into engine options.
async fn effective_options(script: &str, c: &TestConfig) -> Result<Options> {
    let mut o = script_options(script).await?;
    if c.agents == 0 {
        bail!("The number of agents must be 1 or more");
    }
    o.vusers = c.vusers_per_agent;
    match c.threshold {
        Threshold::Duration => {
            o.duration = parse_duration(&c.duration)?;
            o.iterations = None;
        }
        Threshold::Iterations => {
            o.iterations = Some(c.iterations.context("Enter the number of iterations")?);
            o.duration = Duration::ZERO;
        }
    }
    o.ramp_up = if c.ramp_up.enabled && c.load_model == LoadModel::Rate {
        // Arrival rate: one linear ramp from 0 to the target rate over `interval`.
        parse_duration(&c.ramp_up.interval)?
    } else if c.ramp_up.enabled && c.vusers_per_agent > c.ramp_up.initial {
        let steps = StepRamp {
            initial: c.ramp_up.initial,
            step: c.ramp_up.step.max(1),
            delay_secs: parse_duration(&c.ramp_up.initial_sleep)?.as_secs_f64(),
            interval_secs: parse_duration(&c.ramp_up.interval)?.as_secs_f64(),
        };
        o.steps = Some(steps);
        steps.offset(c.vusers_per_agent - 1)
    } else {
        Duration::ZERO
    };
    o.graceful_stop = parse_duration(&c.graceful_stop)?;
    o.timeout = parse_duration(&c.timeout)?;
    o.insecure = c.insecure;
    o.rate = match c.load_model {
        LoadModel::Vusers => None,
        LoadModel::Rate => {
            if c.threshold != Threshold::Duration {
                bail!("A requests-per-second (arrival rate) test can only end by duration");
            }
            let r = c
                .rate
                .filter(|r| r.is_finite() && *r > 0.0)
                .context("Enter how many iterations to start per second")?;
            // Each agent runs its share; `ramp_up` is a linear rate ramp.
            Some(r / c.agents as f64)
        }
    };
    pinned_hosts(&c.target_hosts)?;
    for v in &c.env {
        if !crate::envvars::valid_name(&v.name) {
            bail!("Invalid environment variable name: {}", v.name);
        }
    }
    o.validate()?;
    Ok(o)
}

/// The hosts of a test that have an address to pin them to. Anything that could not
/// take effect is an error: load must never go to the unpinned server by surprise.
pub(crate) fn pinned_hosts(hosts: &[TargetHost]) -> Result<Vec<(String, IpAddr)>> {
    let mut out = Vec::new();
    for h in hosts {
        let domain = h.domain.trim().trim_end_matches('.').to_ascii_lowercase();
        let Some(ip) = h.ip.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let is_name = !domain.is_empty()
            && domain.parse::<IpAddr>().is_err()
            && domain
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_'));
        if !is_name {
            bail!(
                "Enter only a domain name to pin, without http:// or a port: {}",
                h.domain
            );
        }
        let Ok(ip) = ip.parse::<IpAddr>() else {
            bail!("Not an IP address: {ip}");
        };
        out.push((domain, ip));
    }
    Ok(out)
}

/// Data files a script reads (`data.csv("users.csv")`), looked up next to the script
/// and pinned to their current revision.
fn resolve_data_files(
    scripts: &ScriptStore,
    script_path: &str,
    content: &str,
) -> Result<Vec<DataFileRef>> {
    let dir = script_path.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
    let mut out = Vec::new();
    for name in data_file_names(content) {
        let path = if dir.is_empty() {
            name.clone()
        } else {
            format!("{dir}/{name}")
        };
        let path = crate::scripts::clean_path(&path)?;
        let f = scripts.get(&path, None).map_err(|_| {
            anyhow::anyhow!(
                "The data file `{name}` read by the script is missing. Upload it as {path} on the Scripts page"
            )
        })?;
        out.push(DataFileRef {
            name,
            path,
            revision: f.revision,
            size: f.content.len() as u64,
        });
    }
    Ok(out)
}

pub(crate) async fn create_test(
    State(app): State<Arc<App>>,
    Json(req): Json<CreateTestRequest>,
) -> ApiResult<Json<TestRun>> {
    if req.config.script_path.is_empty() {
        return Err(bad("Choose a script"));
    }
    let file = app
        .lock()
        .scripts
        .get(&req.config.script_path, req.config.script_revision)
        .map_err(bad)?;
    let opts = effective_options(&file.content, &req.config)
        .await
        .map_err(|e| bad(format!("{e:#}")))?;
    let mut st = app.lock();
    let data_files = resolve_data_files(&st.scripts, &req.config.script_path, &file.content)
        .map_err(|e| bad(format!("{e:#}")))?;
    st.seq += 1;
    let id = format!("{}-{}", now_ms(), st.seq);
    let scheduled = req.scheduled_at_unix_ms.filter(|t| *t > now_ms());
    let run = TestRun {
        id: id.clone(),
        name: test_name(req.name),
        description: req.description,
        tags: req.tags,
        status: if !req.start {
            TestStatus::Ready
        } else if scheduled.is_some() {
            TestStatus::Scheduled
        } else {
            TestStatus::Queued
        },
        created_at_unix_ms: now_ms(),
        scheduled_at_unix_ms: if req.start { scheduled } else { None },
        started_at_unix_ms: None,
        config: req.config,
        script: file.content,
        script_revision: file.revision,
        options: TestOptions::from(&opts),
        report: None,
        error: None,
        comment: String::new(),
        logs: vec![],
        baseline: false,
        data_files,
    };
    let cancel = CancelToken::new();
    st.tests.insert(
        id.clone(),
        TestEntry {
            run: run.clone(),
            timeline: vec![],
            monitors: vec![],
            live: broadcast::channel(1024).0,
            cancel: cancel.clone(),
            exec: None,
        },
    );
    persist(&app, &run);
    if !req.start {
        return Ok(Json(run));
    }
    drop(st);
    tokio::spawn(drive(app.clone(), id, opts, scheduled, cancel));
    Ok(Json(run))
}

fn test_name(name: String) -> String {
    if name.trim().is_empty() {
        "Untitled test".into()
    } else {
        name
    }
}

/// Edit a saved (`ready`) test. The script is snapshotted again at the chosen revision.
pub(crate) async fn update_test(
    State(app): State<Arc<App>>,
    Path(id): Path<String>,
    Json(req): Json<CreateTestRequest>,
) -> ApiResult<Json<TestRun>> {
    if req.config.script_path.is_empty() {
        return Err(bad("Choose a script"));
    }
    let file = app
        .lock()
        .scripts
        .get(&req.config.script_path, req.config.script_revision)
        .map_err(bad)?;
    let opts = effective_options(&file.content, &req.config)
        .await
        .map_err(|e| bad(format!("{e:#}")))?;
    let mut st = app.lock();
    let data_files = resolve_data_files(&st.scripts, &req.config.script_path, &file.content)
        .map_err(|e| bad(format!("{e:#}")))?;
    let e = st.tests.get_mut(&id).ok_or_else(|| not_found("Test"))?;
    if e.run.status != TestStatus::Ready {
        return Err(ApiErr(
            StatusCode::CONFLICT,
            "A test that has already run can't be edited. Clone it to make a new one".into(),
        ));
    }
    e.run.name = test_name(req.name);
    e.run.description = req.description;
    e.run.tags = req.tags;
    e.run.config = req.config;
    e.run.script = file.content;
    e.run.script_revision = file.revision;
    e.run.options = TestOptions::from(&opts);
    e.run.data_files = data_files;
    let run = e.run.clone();
    persist(&app, &run);
    Ok(Json(run))
}

#[derive(Deserialize, Default)]
pub(crate) struct StartRequest {
    #[serde(default)]
    scheduled_at_unix_ms: Option<u64>,
}

/// Run a saved (`ready`) test now, or schedule it.
pub(crate) async fn start_test(
    State(app): State<Arc<App>>,
    Path(id): Path<String>,
    body: Option<Json<StartRequest>>,
) -> ApiResult<Json<TestRun>> {
    let req = body.map(|b| b.0).unwrap_or_default();
    let started = || {
        ApiErr(
            StatusCode::CONFLICT,
            "This test has already run or is running".into(),
        )
    };
    let (script, config) = {
        let st = app.lock();
        let e = st.tests.get(&id).ok_or_else(|| not_found("Test"))?;
        if e.run.status != TestStatus::Ready {
            return Err(started());
        }
        (e.run.script.clone(), e.run.config.clone())
    };
    let opts = effective_options(&script, &config)
        .await
        .map_err(|e| bad(format!("{e:#}")))?;
    let mut st = app.lock();
    let e = st.tests.get_mut(&id).ok_or_else(|| not_found("Test"))?;
    if e.run.status != TestStatus::Ready {
        return Err(started());
    }
    if e.run.script != script || e.run.config != config {
        return Err(ApiErr(
            StatusCode::CONFLICT,
            "The test was changed just now. Try again".into(),
        ));
    }
    let scheduled = req.scheduled_at_unix_ms.filter(|t| *t > now_ms());
    e.run.scheduled_at_unix_ms = scheduled;
    set_status(
        e,
        if scheduled.is_some() {
            TestStatus::Scheduled
        } else {
            TestStatus::Queued
        },
        None,
    );
    let cancel = CancelToken::new();
    e.cancel = cancel.clone();
    let run = e.run.clone();
    persist(&app, &run);
    drop(st);
    tokio::spawn(drive(app.clone(), id, opts, scheduled, cancel));
    Ok(Json(run))
}

pub(crate) async fn stop_test(
    State(app): State<Arc<App>>,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    let st = app.lock();
    let e = st.tests.get(&id).ok_or_else(|| not_found("Test"))?;
    e.cancel.cancel();
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct Ids {
    ids: Vec<String>,
}

async fn delete_tests(State(app): State<Arc<App>>, Json(b): Json<Ids>) -> ApiResult<StatusCode> {
    let mut st = app.lock();
    if b.ids
        .iter()
        .any(|id| st.tests.get(id).is_some_and(|e| e.run.status.is_active()))
    {
        return Err(ApiErr(
            StatusCode::CONFLICT,
            "A running test can't be deleted. Stop it first".into(),
        ));
    }
    for id in &b.ids {
        if let Some(e) = st.tests.remove(id) {
            e.cancel.cancel();
            if let Some(d) = &app.data_dir {
                let _ = std::fs::remove_file(d.join("tests").join(format!("{id}.json")));
            }
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct CommentBody {
    comment: String,
}

async fn set_comment(
    State(app): State<Arc<App>>,
    Path(id): Path<String>,
    Json(b): Json<CommentBody>,
) -> ApiResult<StatusCode> {
    let mut st = app.lock();
    let e = st.tests.get_mut(&id).ok_or_else(|| not_found("Test"))?;
    e.run.comment = b.comment;
    persist(&app, &e.run);
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct BaselineBody {
    baseline: bool,
}

/// Marks a finished test as the reference for its script. Only one per script.
async fn set_baseline(
    State(app): State<Arc<App>>,
    Path(id): Path<String>,
    Json(b): Json<BaselineBody>,
) -> ApiResult<StatusCode> {
    let mut st = app.lock();
    let e = st.tests.get(&id).ok_or_else(|| not_found("Test"))?;
    if b.baseline && e.run.report.is_none() {
        return Err(bad("Only a finished test can be the baseline"));
    }
    let script = e.run.config.script_path.clone();
    let mut changed = Vec::new();
    for (tid, t) in st.tests.iter_mut() {
        let next = if *tid == id {
            b.baseline
        } else if t.run.config.script_path == script && b.baseline {
            false
        } else {
            t.run.baseline
        };
        if t.run.baseline != next {
            t.run.baseline = next;
            changed.push(t.run.clone());
        }
    }
    drop(st);
    for r in &changed {
        persist(&app, r);
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn get_env(State(app): State<Arc<App>>) -> Json<Vec<crate::envvars::PublicVar>> {
    Json(app.env.public())
}

async fn put_env(
    State(app): State<Arc<App>>,
    Json(b): Json<Vec<crate::envvars::VarInput>>,
) -> ApiResult<Json<Vec<crate::envvars::PublicVar>>> {
    app.env.replace(b).map_err(|e| bad(format!("{e:#}")))?;
    Ok(Json(app.env.public()))
}

async fn live(
    State(app): State<Arc<App>>,
    Path(id): Path<String>,
    ws: WebSocketUpgrade,
) -> ApiResult<Response> {
    if !app.lock().tests.contains_key(&id) {
        return Err(not_found("Test"));
    }
    Ok(ws.on_upgrade(move |socket| live_socket(app, id, socket)))
}

async fn live_socket(app: Arc<App>, id: String, mut socket: WebSocket) {
    // Snapshot and subscription are taken under one lock, so no event falls in between.
    let (first, mut rx) = {
        let st = app.lock();
        let Some(e) = st.tests.get(&id) else { return };
        let mut first = vec![serde_json::to_string(&LiveEvent::Snapshot {
            test: Box::new(e.run.clone()),
            timeline: e.timeline.clone(),
            monitors: e.monitors.clone(),
            error_samples: e
                .exec
                .as_ref()
                .map(|x| x.error_samples.clone())
                .or_else(|| e.run.report.as_ref().map(|r| r.error_samples.clone()))
                .unwrap_or_default(),
        })];
        if let Some(r) = &e.run.report {
            first.push(serde_json::to_string(&LiveEvent::Report {
                report: Box::new(r.clone()),
            }));
        }
        (first, e.live.subscribe())
    };
    let finished = first.len() > 1;
    for m in first.into_iter().flatten() {
        if socket.send(Message::Text(m.into())).await.is_err() {
            return;
        }
    }
    if finished {
        let _ = socket.send(Message::Close(None)).await;
        return;
    }
    loop {
        tokio::select! {
            m = rx.recv() => match m {
                Ok(text) => {
                    let is_report = text.starts_with("{\"type\":\"report\"");
                    if socket.send(Message::Text(text.to_string().into())).await.is_err() {
                        return;
                    }
                    if is_report {
                        let _ = socket.send(Message::Close(None)).await;
                        return;
                    }
                }
                // Too slow to keep up: close; the client reconnects and gets a fresh snapshot.
                Err(broadcast::error::RecvError::Lagged(_)) => return,
                Err(broadcast::error::RecvError::Closed) => return,
            },
            m = socket.recv() => match m {
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return,
                _ => {}
            },
        }
    }
}

// ── test execution ─────────────────────────────────────────────────────

async fn drive(
    app: Arc<App>,
    id: String,
    opts: Options,
    scheduled: Option<u64>,
    cancel: CancelToken,
) {
    if let Some(at) = scheduled {
        let wait = Duration::from_millis(at.saturating_sub(now_ms()));
        tokio::select! {
            _ = tokio::time::sleep(wait) => {}
            _ = cancel.cancelled() => {
                let mut st = app.lock();
                if let Some(e) = st.tests.get_mut(&id) {
                    set_status(e, TestStatus::Canceled, None);
                    log(e, LogLevel::Info, "controller", "The schedule was canceled");
                    persist(&app, &e.run);
                }
                return;
            }
        }
        let mut st = app.lock();
        let Some(e) = st.tests.get_mut(&id) else {
            return;
        };
        set_status(e, TestStatus::Queued, None);
    }

    // From here on the test counts as active, so no new check starts either.
    crate::security::make_way(&app);
    crate::connection::make_way(&app);

    // Never start without the pins the test asks for: the load would go elsewhere.
    let hosts = {
        let mut st = app.lock();
        let Some(e) = st.tests.get_mut(&id) else {
            return;
        };
        match pinned_hosts(&e.run.config.target_hosts) {
            Ok(h) => h,
            Err(err) => {
                let msg = format!("{err:#}");
                log(e, LogLevel::Error, "controller", msg.clone());
                set_status(e, TestStatus::Failed, Some(msg));
                persist(&app, &e.run);
                return;
            }
        }
    };

    // Pick agents.
    let (agent_ids, sampling, ignore_too_many_errors, slo) = {
        let mut st = app.lock();
        let Some(e) = st.tests.get(&id) else { return };
        let cfg = e.run.config.clone();
        let mut usable: Vec<String> = st
            .agents
            .values()
            .filter(|a| {
                a.info.approved
                    && a.info.state == AgentState::Ready
                    && a.tx.is_some()
                    && cfg
                        .region
                        .as_deref()
                        .is_none_or(|r| r.is_empty() || r == a.info.region)
            })
            .map(|a| a.info.id.clone())
            .collect();
        let need = cfg.agents as usize;
        let e = st.tests.get_mut(&id).expect("checked above");
        if usable.len() < need {
            let msg = format!(
                "Not enough agents available (needed {need}, available {}{})",
                usable.len(),
                cfg.region
                    .as_deref()
                    .filter(|r| !r.is_empty())
                    .map(|r| format!(", region {r}"))
                    .unwrap_or_default()
            );
            log(e, LogLevel::Error, "controller", msg.clone());
            set_status(e, TestStatus::Failed, Some(msg));
            persist(&app, &e.run);
            return;
        }
        usable.truncate(need);
        e.exec = Some(Exec {
            agents: usable.clone(),
            spans: HashMap::new(),
            counted_from: None,
            start: Instant::now(),
            last_tick: Instant::now(),
            ticks: 0,
            pending: Interval::default(),
            total: Interval::default(),
            active: HashMap::new(),
            done: HashMap::new(),
            seen_errors: HashSet::new(),
            error_samples: Vec::new(),
            window: VecDeque::new(),
            heat: Vec::new(),
            stopped: None,
            abort_reason: None,
        });
        e.run.started_at_unix_ms = Some(now_ms());
        set_status(e, TestStatus::Running, None);
        persist(&app, &e.run);
        let names: Vec<String> = usable.clone();
        log(
            e,
            LogLevel::Info,
            "controller",
            format!(
                "Starting on {} agent(s): {} ({} vusers per agent)",
                need,
                names.join(", "),
                opts.vusers
            ),
        );
        for (domain, ip) in &hosts {
            log(
                e,
                LogLevel::Info,
                "controller",
                format!("Pinned host: {domain} -> {ip}"),
            );
        }
        for a in &usable {
            if let Some(s) = st.agents.get_mut(a) {
                s.info.state = AgentState::Busy;
                s.info.test_id = Some(id.clone());
            }
        }
        (
            usable,
            Duration::from_secs(cfg.sampling_interval.clamp(1, 60)),
            cfg.ignore_too_many_errors,
            cfg.slo.clone(),
        )
    };

    // Start agents (one second apart with safe distribution).
    let (script, safe, test_env, data_files, param) = {
        let st = app.lock();
        let e = &st.tests[&id];
        let mut files = BTreeMap::new();
        for f in &e.run.data_files {
            match st.scripts.get(&f.path, Some(f.revision)) {
                Ok(file) => {
                    files.insert(f.name.clone(), file.content);
                }
                Err(err) => eprintln!("data file {} r{} missing: {err:#}", f.path, f.revision),
            }
        }
        (
            e.run.script.clone(),
            e.run.config.safe_distribution,
            e.run.config.env.clone(),
            files,
            e.run.config.param.clone(),
        )
    };
    let (env, secrets) = app.env.resolve(&test_env);
    let n_agents = agent_ids.len() as u64;
    for (i, a) in agent_ids.iter().enumerate() {
        if safe && i > 0 {
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(1)) => {}
                _ = cancel.cancelled() => {}
            }
        }
        let mut st = app.lock();
        let Some(exec) = st.tests.get_mut(&id).and_then(|e| e.exec.as_mut()) else {
            return;
        };
        if cancel.is_cancelled() {
            // Stopped before this agent's turn: there is nothing to wait for.
            exec.done.insert(
                a.clone(),
                AgentResult {
                    end_reason: "interrupted".into(),
                    hard_stopped: false,
                    error: None,
                },
            );
            continue;
        }
        exec.spans.insert(
            a.clone(),
            Span {
                from: Instant::now(),
                to: None,
            },
        );
        if let Some(tx) = st.agents.get(a).and_then(|s| s.tx.as_ref()) {
            let _ = tx.send(ToAgent::Start {
                test_id: id.clone(),
                script: script.clone(),
                options: Box::new(WireOptions::from(&opts)),
                env: env.clone(),
                files: data_files.clone(),
                secrets: secrets.clone(),
                vu_id_offset: i as u64 * opts.vusers,
                partition: (i as u64, n_agents),
                param: param.clone(),
                hosts: hosts.clone(),
            });
        }
    }

    // Watch until every agent reports done.
    let expected_end = if opts.duration.is_zero() {
        None
    } else {
        Some(opts.duration + Duration::from_secs(agent_ids.len() as u64))
    };
    let grace = opts.graceful_stop + Duration::from_secs(15);
    let mut stop_sent: Option<Instant> = None;
    // Sample a little after each agent second, so their intervals have arrived.
    let mut ticker = tokio::time::interval_at(
        tokio::time::Instant::now() + sampling + Duration::from_millis(300),
        sampling,
    );
    // Two samples in a row would put a second's requests into a much shorter time.
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let started = Instant::now();
    loop {
        let sample_due = tokio::select! {
            _ = ticker.tick() => true,
            _ = cancel.cancelled(), if stop_sent.is_none() => false,
        };
        let mut st = app.lock();
        let St { tests, agents, .. } = &mut *st;
        let Some(e) = tests.get_mut(&id) else { return };
        // When every agent is done, `finish` takes the last sample.
        if e.exec
            .as_ref()
            .is_some_and(|x| x.done.len() >= agent_ids.len())
        {
            break;
        }
        if sample_due {
            sample(e, agents, opts.vusers * agent_ids.len() as u64);
        }
        let exec = e.exec.as_ref().expect("running test has exec");

        let mut stop_reason: Option<(&'static str, String)> = None;
        if cancel.is_cancelled() {
            stop_reason = Some(("interrupted", "Stopped by the user".into()));
        } else if exec.done.values().any(|r| r.end_reason == "init_failed") {
            // One agent's vusers could not start (e.g. a wrong password in `init`), so
            // the others would fail the same way: stop them instead of running to the end.
            stop_reason = Some((
                "init_failed",
                "Stopping the test because vusers keep failing to start (init)".into(),
            ));
        } else if expected_end.is_some_and(|d| started.elapsed() > d + grace) {
            stop_reason = Some((
                "overran",
                "Stopping because the test ran past its planned end".into(),
            ));
        } else if let Some(why) = slo_breach(&slo, exec, e.run.config.ignore_samples) {
            stop_reason = Some((
                "slo_breach",
                format!("Stopping automatically because a goal was missed: {why}"),
            ));
            e.exec.as_mut().expect("exec").abort_reason = Some(why);
        } else if !ignore_too_many_errors && exec.ticks >= 10 {
            let t = exec.total.total();
            if t.count >= 100 && t.errors * 2 > t.count {
                stop_reason = Some((
                    "too_many_errors",
                    format!(
                        "Stopping because the error rate went over 50% ({} / {})",
                        t.errors, t.count
                    ),
                ));
            }
        }
        match (stop_reason, stop_sent) {
            (Some((reason, why)), None) => {
                stop_sent = Some(Instant::now());
                e.exec.as_mut().expect("exec").stopped = Some(reason);
                log(e, LogLevel::Warn, "controller", why);
                set_status(e, TestStatus::Stopping, None);
                for a in &agent_ids {
                    if let Some(tx) = agents.get(a).and_then(|s| s.tx.as_ref()) {
                        let _ = tx.send(ToAgent::Stop {
                            test_id: id.clone(),
                        });
                    }
                }
            }
            (_, Some(at)) if at.elapsed() > grace => {
                let exec = e.exec.as_mut().expect("exec");
                let missing: Vec<String> = agent_ids
                    .iter()
                    .filter(|a| !exec.done.contains_key(*a))
                    .cloned()
                    .collect();
                for a in &missing {
                    exec.done.insert(
                        a.clone(),
                        AgentResult {
                            end_reason: "interrupted".into(),
                            hard_stopped: false,
                            error: Some("No response".into()),
                        },
                    );
                }
                log(
                    e,
                    LogLevel::Error,
                    "controller",
                    format!(
                        "Giving up on agents that don't respond: {}",
                        missing.join(", ")
                    ),
                );
                break;
            }
            _ => {}
        }
    }

    finish(&app, &id, &opts);
}

/// Turns everything agents sent since the last sample into one tick.
fn sample(e: &mut TestEntry, agents: &BTreeMap<String, AgentSlot>, target_vusers: u64) {
    let Some(exec) = e.exec.as_mut() else { return };
    let iv = std::mem::take(&mut exec.pending);
    let secs = exec.last_tick.elapsed().as_secs_f64().max(1e-3);
    exec.last_tick = Instant::now();
    exec.ticks += 1;
    let elapsed = exec.start.elapsed().as_secs_f64();
    let ignore = e.run.config.ignore_samples;
    if exec.ticks > ignore {
        exec.total.merge(&iv);
    }
    if exec.ticks == ignore {
        // The first counted second starts where the measurements left out so far end.
        exec.counted_from = exec
            .spans
            .iter()
            .filter(|(a, _)| !exec.done.contains_key(*a))
            .map(|(_, s)| s.to.unwrap_or(exec.last_tick))
            .min()
            .or(Some(exec.last_tick));
    }
    let t = iv.total();
    if exec.ticks > ignore {
        exec.window.push_back(t.clone());
        while exec.window.len() > 120 {
            exec.window.pop_front();
        }
    }
    let before = exec.error_samples.len();
    push_samples(&mut exec.error_samples, &iv.error_samples);
    let new_samples: Vec<ErrorSample> = exec.error_samples[before..].to_vec();
    let h = &t.hist;
    let ms = |q: f64| h.value_at_quantile(q) as f64 / 1000.0;
    exec.heat.push((elapsed, heat_rows(h)));
    let new_script_errors: Vec<String> = iv
        .script_errors
        .keys()
        .filter(|k| exec.seen_errors.insert((*k).clone()))
        .cloned()
        .collect();
    let tick = Tick {
        elapsed_secs: elapsed,
        active_vusers: exec.active.values().sum(),
        target_vusers,
        requests: t.count,
        errors: t.errors,
        rps: t.count as f64 / secs,
        p50_ms: ms(0.5),
        p95_ms: ms(0.95),
        p99_ms: ms(0.99),
        failed_checks: iv.checks.values().map(|c| c.1).sum(),
        new_script_errors: new_script_errors.clone(),
        dropped_iterations: iv.dropped_iterations,
        mean_ms: if h.is_empty() { 0.0 } else { h.mean() / 1000.0 },
        mttfb_ms: t.ttfb_ms(),
        bytes: t.bytes,
        per_request: iv
            .requests
            .iter()
            .map(|(k, m)| {
                (
                    k.clone(),
                    RequestTick {
                        requests: m.count,
                        errors: m.errors,
                        mean_ms: if m.hist.is_empty() {
                            0.0
                        } else {
                            m.hist.mean() / 1000.0
                        },
                        mttfb_ms: m.ttfb_ms(),
                        bytes: m.bytes,
                    },
                )
            })
            .collect(),
    };
    let agent_names = exec.agents.clone();
    e.timeline.push(tick.clone());
    emit(e, &LiveEvent::Tick { tick });
    if !new_samples.is_empty() {
        emit(
            e,
            &LiveEvent::ErrorSamples {
                samples: new_samples,
            },
        );
    }
    for err in new_script_errors {
        log(e, LogLevel::Error, "script", err);
    }
    for a in agent_names {
        let Some(slot) = agents.get(&a) else { continue };
        let i = &slot.info;
        let sample = MonitorSample {
            elapsed_secs: elapsed,
            cpu_pct: i.cpu_pct,
            mem_used_bytes: i.mem_used_bytes as f64,
            mem_total_bytes: i.mem_total_bytes as f64,
            rx_bps: i.rx_bps,
            tx_bps: i.tx_bps,
            custom: None,
        };
        match e
            .monitors
            .iter_mut()
            .find(|m| m.kind == MonitorKind::Agent && m.name == i.name)
        {
            Some(m) => m.samples.push(sample.clone()),
            None => e.monitors.push(MonitorSeries {
                kind: MonitorKind::Agent,
                name: i.name.clone(),
                samples: vec![sample.clone()],
            }),
        }
        emit(
            e,
            &LiveEvent::Monitor {
                kind: MonitorKind::Agent,
                name: i.name.clone(),
                sample,
            },
        );
    }
}

/// Whether the last `abort_window_secs` of samples break the error-rate or p95 target.
/// Needs a full window and at least 20 requests in it, so a slow first request cannot
/// stop a test.
fn slo_breach(slo: &Slo, exec: &Exec, ignore: u64) -> Option<String> {
    if !slo.abort_on_breach || exec.ticks <= ignore {
        return None;
    }
    let n = slo.abort_window_secs.clamp(3, 120) as usize;
    if exec.window.len() < n {
        return None;
    }
    let mut w = Metric::default();
    for m in exec.window.iter().rev().take(n) {
        w.merge(m);
    }
    if w.count < 20 {
        return None;
    }
    if let Some(max) = slo.max_error_rate_pct {
        let rate = w.errors as f64 * 100.0 / w.count as f64;
        if rate > max {
            return Some(format!(
                "error rate over the last {n} s was {rate:.1}%, goal is {max}% or less"
            ));
        }
    }
    if let Some(max) = slo.max_p95_ms {
        let p95 = w.hist.value_at_quantile(0.95) as f64 / 1000.0;
        if p95 > max {
            return Some(format!(
                "p95 over the last {n} s was {p95:.0} ms, goal is {max} ms or less"
            ));
        }
    }
    None
}

fn summary(m: &Metric, peak_rps: f64) -> LatencySummary {
    let h = &m.hist;
    let empty = h.is_empty();
    let ms = |us: u64| us as f64 / 1000.0;
    LatencySummary {
        count: m.count,
        errors: m.errors,
        bytes: m.bytes,
        mean_ms: if empty { 0.0 } else { h.mean() / 1000.0 },
        min_ms: if empty { 0.0 } else { ms(h.min()) },
        p50_ms: ms(h.value_at_quantile(0.50)),
        p90_ms: ms(h.value_at_quantile(0.90)),
        p95_ms: ms(h.value_at_quantile(0.95)),
        p99_ms: ms(h.value_at_quantile(0.99)),
        max_ms: ms(h.max()),
        stddev_ms: if empty { 0.0 } else { h.stdev() / 1000.0 },
        mttfb_ms: m.ttfb_ms(),
        peak_rps,
        statuses: m
            .statuses
            .iter()
            .map(|(k, v)| (k.to_string(), *v))
            .collect(),
        error_kinds: m.error_kinds.clone(),
        phases: m.phases(),
    }
}

/// Columns a heatmap has at most. More would not be visible, only make reports larger.
const HEAT_COLUMNS: usize = 240;

fn heatmap(samples: &[(f64, Vec<(u16, u64)>)]) -> Option<Heatmap> {
    let used = || {
        samples
            .iter()
            .flat_map(|(_, rows)| rows.iter().map(|r| r.0))
    };
    let (low, high) = (used().min()?, used().max()?);
    let mut map = Heatmap {
        edges_ms: (low..=high + 1).map(heat_row_ms).collect(),
        ..Default::default()
    };
    for (col, group) in samples
        .chunks(samples.len().div_ceil(HEAT_COLUMNS))
        .enumerate()
    {
        map.until_secs.push(group[group.len() - 1].0);
        let mut rows: BTreeMap<u16, u64> = BTreeMap::new();
        for (row, n) in group.iter().flat_map(|(_, rows)| rows) {
            *rows.entry(*row).or_default() += n;
        }
        let cells = rows.iter().map(|(r, n)| (col as u32, (r - low) as u32, *n));
        map.cells.extend(cells);
    }
    Some(map)
}

fn finish(app: &App, id: &str, opts: &Options) {
    let mut st = app.lock();
    let St { tests, agents, .. } = &mut *st;
    let Some(e) = tests.get_mut(id) else { return };
    // Pick up the agents' last intervals.
    let target = e.exec.as_ref().map_or(0, |x| x.agents.len() as u64) * opts.vusers;
    sample(e, agents, target);
    let exec = e.exec.take().expect("running test has exec");
    for a in &exec.agents {
        if let Some(s) = agents.get_mut(a) {
            if s.info.test_id.as_deref() == Some(id) {
                s.info.test_id = None;
                if s.tx.is_some() {
                    s.info.state = AgentState::Ready;
                }
            }
        }
    }
    let (duration_secs, counted_secs) = exec.secs(e.run.config.ignore_samples);
    let ignore = e.run.config.ignore_samples as usize;
    let mut prev = 0.0;
    let mut peak = 0.0f64;
    let mut peaks: HashMap<&str, f64> = HashMap::new();
    for (i, t) in e.timeline.iter().enumerate() {
        let secs = (t.elapsed_secs - prev).max(1e-3);
        prev = t.elapsed_secs;
        if i < ignore {
            continue;
        }
        peak = peak.max(t.requests as f64 / secs);
        for (k, r) in &t.per_request {
            let p = peaks.entry(k.as_str()).or_default();
            *p = p.max(r.requests as f64 / secs);
        }
    }
    let tot = exec.total.full_total();
    let mut errors: Vec<(String, String)> = exec
        .done
        .iter()
        .filter_map(|(a, r)| r.error.clone().map(|m| (a.clone(), m)))
        .collect();
    errors.sort();
    let lost_agents: Vec<String> = errors.iter().map(|(a, _)| a.clone()).collect();
    let errors: Vec<String> = errors.iter().map(|(a, m)| format!("{a}: {m}")).collect();
    let all_failed = !exec.done.is_empty() && exec.done.values().all(|r| r.error.is_some());
    let init_failed = exec.done.values().any(|r| r.end_reason == "init_failed");
    let end_reason = if let Some(why) = exec.stopped {
        why.to_string()
    } else if init_failed {
        "init_failed".to_string()
    } else if all_failed {
        "error".to_string()
    } else if !lost_agents.is_empty() {
        "agent_lost".to_string()
    } else {
        exec.done
            .values()
            .next()
            .map(|r| r.end_reason.clone())
            .unwrap_or_else(|| "error".into())
    };
    let report = Report {
        options: TestOptions::from(opts),
        started_at_unix_ms: e.run.started_at_unix_ms.unwrap_or(0),
        duration_secs,
        counted_secs: Some(counted_secs),
        lost_agents,
        end_reason: end_reason.clone(),
        hard_stopped: exec.done.values().any(|r| r.hard_stopped),
        iterations: exec.total.iterations,
        rps: tot.count as f64 / counted_secs.max(1e-3),
        total: summary(&tot, peak),
        requests: exec
            .total
            .requests
            .iter()
            .map(|(k, m)| {
                (
                    k.clone(),
                    summary(m, peaks.get(k.as_str()).copied().unwrap_or(0.0)),
                )
            })
            .collect(),
        checks: exec
            .total
            .checks
            .iter()
            .map(|(k, (p, f))| {
                (
                    k.clone(),
                    CheckSummary {
                        passes: *p,
                        fails: *f,
                    },
                )
            })
            .collect(),
        script_errors: exec.total.script_errors.clone(),
        timeline: e.timeline.clone(),
        monitors: e.monitors.clone(),
        dropped_iterations: exec.total.dropped_iterations,
        unfinished_requests: exec.total.unfinished_requests,
        error_samples: exec.error_samples.clone(),
        abort_reason: exec.abort_reason.clone(),
        heatmap: heatmap(&exec.heat),
    };
    for m in &errors {
        log(e, LogLevel::Error, "controller", m.clone());
    }
    log(
        e,
        LogLevel::Info,
        "controller",
        format!(
            "Finished: {} requests, {} errors, {:.1} s",
            tot.count, tot.errors, duration_secs
        ),
    );
    e.run.report = Some(report.clone());
    let (status, err) = if all_failed {
        (TestStatus::Failed, Some(errors.join("; ")))
    } else if end_reason == "init_failed" {
        (
            TestStatus::Failed,
            Some(
                "Vusers couldn't start. The script's init (login and so on) kept failing. \
                 Check the script errors."
                    .into(),
            ),
        )
    } else if exec.stopped.is_some() {
        (TestStatus::Stopped, None)
    } else if end_reason == "agent_lost" {
        // The server got less load than planned, so this must not look like a pass.
        (
            TestStatus::Failed,
            Some(format!(
                "Not every agent finished the test, so the load was lower than planned ({})",
                errors.join("; ")
            )),
        )
    } else {
        (TestStatus::Finished, None)
    };
    set_status(e, status, err);
    emit(
        e,
        &LiveEvent::Report {
            report: Box::new(report),
        },
    );
    persist(app, &e.run);
}

// ── scripts API ────────────────────────────────────────────────────────

pub(crate) async fn list_scripts(State(app): State<Arc<App>>) -> Json<Vec<ScriptEntry>> {
    Json(app.lock().scripts.list())
}

#[derive(Deserialize)]
pub(crate) struct FileQuery {
    pub(crate) path: String,
    pub(crate) revision: Option<u64>,
}

pub(crate) async fn get_script(
    State(app): State<Arc<App>>,
    Query(q): Query<FileQuery>,
) -> ApiResult<Json<ScriptFile>> {
    app.lock()
        .scripts
        .get(&q.path, q.revision)
        .map(Json)
        .map_err(|e| ApiErr(StatusCode::NOT_FOUND, e.to_string()))
}

#[derive(Deserialize)]
pub(crate) struct SaveBody {
    pub(crate) path: String,
    pub(crate) content: String,
    #[serde(default)]
    pub(crate) message: String,
}

pub(crate) async fn save_script(
    State(app): State<Arc<App>>,
    Json(b): Json<SaveBody>,
) -> ApiResult<Json<serde_json::Value>> {
    let rev = app
        .lock()
        .scripts
        .save(&b.path, &b.content, &b.message)
        .map_err(bad)?;
    Ok(Json(serde_json::json!({ "revision": rev })))
}

#[derive(Deserialize)]
struct PathBody {
    path: String,
}

async fn create_folder(
    State(app): State<Arc<App>>,
    Json(b): Json<PathBody>,
) -> ApiResult<StatusCode> {
    app.lock().scripts.create_folder(&b.path).map_err(bad)?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct PathsBody {
    paths: Vec<String>,
}

async fn delete_scripts(
    State(app): State<Arc<App>>,
    Json(b): Json<PathsBody>,
) -> ApiResult<StatusCode> {
    app.lock().scripts.delete(&b.paths).map_err(bad)?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct RevQuery {
    path: String,
}

async fn script_revisions(
    State(app): State<Arc<App>>,
    Query(q): Query<RevQuery>,
) -> ApiResult<Json<Vec<ScriptRevision>>> {
    app.lock()
        .scripts
        .revisions(&q.path)
        .map(Json)
        .map_err(|e| ApiErr(StatusCode::NOT_FOUND, e.to_string()))
}

#[derive(Deserialize)]
pub(crate) struct ValidateBody {
    pub(crate) content: String,
    #[serde(default)]
    pub(crate) target_hosts: Vec<TargetHost>,
    #[serde(default)]
    pub(crate) param: String,
    /// Where the script is (or will be) saved; data files are looked up next to it.
    #[serde(default)]
    pub(crate) path: Option<String>,
    /// Test-level variables on top of the global ones.
    #[serde(default)]
    pub(crate) env: Vec<EnvVar>,
}

/// Runs a script on threads of its own, so that one that never waits (`while true do end`)
/// cannot take the controller's. Returns None if it was still running after `limit`.
async fn run_apart(
    cfg: sgrinder_engine::RunConfig,
    limit: Duration,
) -> Option<Result<sgrinder_engine::Report>> {
    let cancel = CancelToken::new();
    let (tx, rx) = tokio::sync::oneshot::channel();
    let token = cancel.clone();
    let spawned = std::thread::Builder::new()
        .name("sgrinder-validate".into())
        .spawn(move || {
            let res = tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build()
                .map_err(anyhow::Error::from)
                .and_then(|rt| {
                    let r = rt.block_on(sgrinder_engine::run(cfg, token, |_| {}));
                    rt.shutdown_background();
                    r
                });
            let _ = tx.send(res);
        });
    if let Err(e) = spawned {
        return Some(Err(e.into()));
    }
    // A task of its own: the script must stop even if the browser gives up waiting.
    let timer = tokio::spawn(async move {
        tokio::time::sleep(limit).await;
        cancel.cancel();
    });
    let res = tokio::time::timeout(limit, rx).await;
    if res.is_ok() {
        timer.abort();
    }
    Some(res.ok()?.unwrap_or_else(|e| Err(e.into())))
}

/// Runs the script once with one vuser on the controller (like nGrinder's Validate).
pub(crate) async fn validate_script(
    State(app): State<Arc<App>>,
    Json(b): Json<ValidateBody>,
) -> Json<ScriptValidation> {
    let mut log = vec!["Running init() and run() once with 1 vuser".to_string()];
    let (mut env, secrets) = app.env.resolve(&b.env);
    if let Some(own) = app.own_url.get() {
        crate::practice::add_env(&mut env, own);
    }
    let mut files = BTreeMap::new();
    {
        let st = app.lock();
        let path = b.path.clone().unwrap_or_default();
        let dir = path.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
        for name in data_file_names(&b.content) {
            let full = if dir.is_empty() {
                name.clone()
            } else {
                format!("{dir}/{name}")
            };
            match crate::scripts::clean_path(&full).and_then(|p| st.scripts.get(&p, None)) {
                Ok(f) => {
                    log.push(format!("Data file {name}: {} bytes", f.content.len()));
                    files.insert(name, f.content.into());
                }
                Err(_) => log.push(format!("Data file {name} not found (upload it as {full})")),
            }
        }
    }
    let (opts, hosts) = match script_options(&b.content).await.and_then(|o| {
        o.validate()?;
        Ok((o, pinned_hosts(&b.target_hosts)?))
    }) {
        Ok(v) => v,
        Err(e) => {
            log.push(format!("Error loading the script: {e:#}"));
            return Json(ScriptValidation {
                ok: false,
                log,
                options: None,
            });
        }
    };
    let run_opts = Options {
        vusers: 1,
        iterations: Some(1),
        duration: Duration::ZERO,
        ramp_up: Duration::ZERO,
        graceful_stop: Duration::from_secs(1),
        timeout: opts.timeout.min(Duration::from_secs(10)),
        insecure: opts.insecure,
        rate: None,
        steps: None,
    };
    let cfg = sgrinder_engine::RunConfig {
        source: b.content,
        chunk_name: "@script".into(),
        options: run_opts,
        script_env: ScriptEnv {
            env,
            files,
            base_dir: None,
            secrets,
            partition: (0, 1),
            param: b.param,
            hosts,
        },
        vu_id_offset: 0,
    };
    let res = run_apart(cfg, VALIDATE_TIMEOUT).await;
    let ok = match res {
        None => {
            log.push("It didn't finish within 30 seconds".into());
            false
        }
        Some(Err(e)) => {
            log.push(format!("Run error: {e:#}"));
            false
        }
        Some(Ok(r)) => {
            for (name, s) in &r.requests {
                let statuses: Vec<String> =
                    s.statuses.iter().map(|(k, v)| format!("{k}×{v}")).collect();
                log.push(format!(
                    "{name} -> {} requests, status {}, average {:.1} ms{}",
                    s.count,
                    if statuses.is_empty() {
                        "-".into()
                    } else {
                        statuses.join(" ")
                    },
                    s.mean_ms,
                    if s.errors > 0 {
                        format!(", errors {:?}", s.error_kinds)
                    } else {
                        String::new()
                    }
                ));
            }
            for (k, c) in &r.checks {
                log.push(format!(
                    "check \"{k}\": {}",
                    if c.fails == 0 { "passed" } else { "failed" }
                ));
            }
            for (k, n) in &r.script_errors {
                log.push(format!("Script error ({n}×): {k}"));
            }
            for e in r.error_samples.iter().take(3) {
                log.push(format!(
                    "Failed request: {} {} -> {}{}",
                    e.method,
                    e.url,
                    if e.status > 0 {
                        e.status.to_string()
                    } else {
                        e.error.clone()
                    },
                    if e.response_body.is_empty() {
                        String::new()
                    } else {
                        format!(
                            " response: {}",
                            e.response_body.chars().take(200).collect::<String>()
                        )
                    }
                ));
            }
            let ok = r.script_errors.is_empty() && r.total.errors == 0;
            log.push(if ok {
                "Validation passed: no errors".into()
            } else {
                "Validation failed".into()
            });
            ok
        }
    };
    Json(ScriptValidation {
        ok,
        log,
        options: Some(TestOptions::from(&opts)),
    })
}

// ── agents API ─────────────────────────────────────────────────────────

pub(crate) async fn list_agents(State(app): State<Arc<App>>) -> Json<Vec<Agent>> {
    Json(app.lock().agents.values().map(|a| a.info.clone()).collect())
}

#[derive(Deserialize)]
struct ApprovedBody {
    approved: bool,
}

async fn set_approved(
    State(app): State<Arc<App>>,
    Path(id): Path<String>,
    Json(b): Json<ApprovedBody>,
) -> ApiResult<StatusCode> {
    let mut st = app.lock();
    let a = st.agents.get_mut(&id).ok_or_else(|| not_found("Agent"))?;
    a.info.approved = b.approved;
    a.denied = !b.approved;
    Ok(StatusCode::NO_CONTENT)
}

async fn stop_agents(State(app): State<Arc<App>>, Json(b): Json<Ids>) -> ApiResult<StatusCode> {
    let st = app.lock();
    for id in &b.ids {
        if let Some(a) = st.agents.get(id) {
            if a.info.state == AgentState::Busy {
                continue;
            }
            if let Some(tx) = &a.tx {
                let _ = tx.send(ToAgent::Shutdown);
            }
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn update_agents() -> ApiErr {
    ApiErr(
        StatusCode::NOT_IMPLEMENTED,
        "Agents can't update themselves yet. Restart them with the new image".into(),
    )
}

async fn agent_monitor(
    State(app): State<Arc<App>>,
    Path(id): Path<String>,
) -> ApiResult<Json<Vec<MonitorSample>>> {
    let st = app.lock();
    let a = st.agents.get(&id).ok_or_else(|| not_found("Agent"))?;
    Ok(Json(a.history.iter().cloned().collect()))
}

async fn agent_connect(
    State(app): State<Arc<App>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    ws: WebSocketUpgrade,
) -> Response {
    ws.on_upgrade(move |socket| agent_socket(app, peer, socket))
}

/// False if the message could not be handed over in time.
async fn send(socket: &mut WebSocket, m: Message, limit: Duration) -> bool {
    matches!(
        tokio::time::timeout(limit, socket.send(m)).await,
        Ok(Ok(()))
    )
}

async fn agent_socket(app: Arc<App>, peer: SocketAddr, mut socket: WebSocket) {
    // The first message must be Hello.
    let hello = match tokio::time::timeout(Duration::from_secs(10), socket.recv()).await {
        Ok(Some(Ok(Message::Text(t)))) => serde_json::from_str::<ToController>(&t).ok(),
        _ => None,
    };
    let Some(ToController::Hello {
        protocol,
        name,
        region,
        version,
        key,
        instance,
    }) = hello
    else {
        return;
    };
    if protocol != PROTOCOL_VERSION {
        eprintln!("agent {name} at {peer} speaks protocol {protocol}, expected {PROTOCOL_VERSION}");
        return;
    }
    let (tx, mut rx) = mpsc::unbounded_channel::<ToAgent>();
    let trusted =
        matches!((&app.agent_key, &key), (Some(k), Some(g)) if crate::agent_key::matches(k, g));
    let (id, conn, approved) = {
        let mut st = app.lock();
        st.seq += 1;
        let conn = st.seq;
        // Same name reconnecting replaces its old (offline) entry; a live duplicate gets a suffix.
        let mut id = name.clone();
        let mut n = 2;
        while st.agents.get(&id).is_some_and(|a| a.tx.is_some()) {
            id = format!("{name}-{n}");
            n += 1;
        }
        let known = !instance.is_empty()
            && st
                .agents
                .values()
                .any(|a| a.instance == instance && a.info.approved);
        let old = st.agents.get(&id);
        let denied = old.is_some_and(|a| a.denied);
        let approved = known
            || (trusted
                && !denied
                && (!app.require_approval || old.is_some_and(|a| a.info.approved)));
        st.agents.insert(
            id.clone(),
            AgentSlot {
                info: Agent {
                    id: id.clone(),
                    name: id.clone(),
                    host: peer.ip().to_string(),
                    port: peer.port(),
                    region,
                    version,
                    state: AgentState::Ready,
                    approved,
                    cpu_pct: 0.0,
                    mem_used_bytes: 0,
                    mem_total_bytes: 0,
                    rx_bps: 0.0,
                    tx_bps: 0.0,
                    test_id: None,
                },
                tx: Some(tx.clone()),
                conn,
                instance,
                denied: denied && !approved,
                history: VecDeque::new(),
                since: Instant::now(),
                offline_since: None,
            },
        );
        (id, conn, approved)
    };
    if approved {
        eprintln!("agent {id} connected from {peer}");
    } else {
        eprintln!("agent {id} connected from {peer} and waits for approval on the Agents page");
    }
    let _ = tx.send(ToAgent::Welcome {
        id: id.clone(),
        approved,
    });

    // Agents report every second, so silence means a frozen agent or a dead network.
    let mut heard = tokio::time::Instant::now();
    let mut ping = tokio::time::interval(Duration::from_secs(5));
    ping.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut gone = "Disconnected";
    loop {
        tokio::select! {
            _ = tokio::time::sleep_until(heard + app.agent_timeout) => {
                gone = "No response";
                break;
            }
            _ = ping.tick() => {
                if !send(&mut socket, Message::Ping(Default::default()), app.agent_timeout).await {
                    break;
                }
            }
            out = rx.recv() => {
                let Some(m) = out else { break };
                let Ok(text) = serde_json::to_string(&m) else { continue };
                if !send(&mut socket, Message::Text(text.into()), app.agent_timeout).await {
                    break;
                }
            }
            msg = socket.recv() => {
                heard = tokio::time::Instant::now();
                let text = match msg {
                    Some(Ok(Message::Text(t))) => t,
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    Some(Ok(_)) => continue,
                };
                match serde_json::from_str::<ToController>(&text) {
                    Ok(ToController::Discovery { event }) => app.discovery.on_event(&id, event),
                    Ok(ToController::Security { check_id, result }) => {
                        app.security.answer(&id, &check_id, result)
                    }
                    Ok(ToController::Connection { check_id, event }) => {
                        app.connection.on_event(&id, &check_id, event)
                    }
                    Ok(m) => on_agent_message(&app, &id, m),
                    Err(e) => eprintln!("bad message from agent {id}: {e}"),
                }
            }
        }
    }

    // Disconnected.
    app.discovery.agent_gone(&id);
    app.security.agent_gone(&id);
    app.connection.agent_gone(&id);
    let mut st = app.lock();
    let St { agents, tests, .. } = &mut *st;
    let Some(slot) = agents.get_mut(&id) else {
        return;
    };
    if slot.conn != conn {
        return;
    }
    slot.tx = None;
    slot.info.state = AgentState::Offline;
    slot.offline_since = Some(Instant::now());
    eprintln!("agent {id} disconnected");
    if let Some(test_id) = slot.info.test_id.take() {
        if let Some(e) = tests.get_mut(&test_id) {
            if let Some(exec) = e.exec.as_mut() {
                exec.done.entry(id.clone()).or_insert(AgentResult {
                    end_reason: "interrupted".into(),
                    hard_stopped: false,
                    error: Some(gone.into()),
                });
                exec.active.insert(id.clone(), 0);
            }
            log(
                e,
                LogLevel::Error,
                &id,
                "Lost the connection to the controller",
            );
        }
    }
}

fn on_agent_message(app: &App, id: &str, m: ToController) {
    let mut st = app.lock();
    let St { agents, tests, .. } = &mut *st;
    match m {
        ToController::Hello { .. }
        | ToController::Discovery { .. }
        | ToController::Security { .. }
        | ToController::Connection { .. } => {}
        ToController::Status {
            cpu_pct,
            mem_used_bytes,
            mem_total_bytes,
            rx_bps,
            tx_bps,
        } => {
            let Some(a) = agents.get_mut(id) else { return };
            a.info.cpu_pct = cpu_pct;
            a.info.mem_used_bytes = mem_used_bytes;
            a.info.mem_total_bytes = mem_total_bytes;
            a.info.rx_bps = rx_bps;
            a.info.tx_bps = tx_bps;
            a.history.push_back(MonitorSample {
                elapsed_secs: a.since.elapsed().as_secs_f64().round(),
                cpu_pct,
                mem_used_bytes: mem_used_bytes as f64,
                mem_total_bytes: mem_total_bytes as f64,
                rx_bps,
                tx_bps,
                custom: None,
            });
            while a.history.len() > AGENT_HISTORY {
                a.history.pop_front();
            }
        }
        ToController::Tick {
            test_id,
            active_vusers,
            interval,
        } => {
            let Some(exec) = tests.get_mut(&test_id).and_then(|e| e.exec.as_mut()) else {
                return;
            };
            if !exec.agents.iter().any(|a| a == id) {
                return;
            }
            match wire::decode(&interval) {
                Ok(iv) => {
                    exec.pending.merge(&iv);
                    exec.active.insert(id.to_string(), active_vusers);
                    if let Some(s) = exec.spans.get_mut(id) {
                        s.to = Some(Instant::now());
                    }
                }
                Err(e) => eprintln!("bad interval from agent {id}: {e:#}"),
            }
        }
        ToController::Done {
            test_id,
            end_reason,
            hard_stopped,
            error,
            duration_secs,
        } => {
            let Some(e) = tests.get_mut(&test_id) else {
                return;
            };
            let Some(exec) = e.exec.as_mut() else { return };
            if !exec.agents.iter().any(|a| a == id) {
                return;
            }
            exec.active.insert(id.to_string(), 0);
            if let (Some(s), Some(secs)) = (exec.spans.get_mut(id), duration_secs) {
                // The agent's own clock, so the time to get going is not counted.
                let now = Instant::now();
                let ran = Duration::try_from_secs_f64(secs).unwrap_or_default();
                s.from = now.checked_sub(ran).map_or(s.from, |t| t.max(s.from));
                s.to = Some(now);
            }
            exec.done.insert(
                id.to_string(),
                AgentResult {
                    end_reason: end_reason.clone(),
                    hard_stopped,
                    error: error.clone(),
                },
            );
            match error {
                Some(err) => log(e, LogLevel::Error, id, format!("Failed: {err}")),
                None => log(e, LogLevel::Info, id, format!("Done ({end_reason})")),
            }
        }
    }
}

// ── read access for the assistant ──────────────────────────────────────

impl App {
    /// Runs `f`, told whether no test is active, while no test can start.
    pub(crate) fn idle<T>(&self, f: impl FnOnce(bool) -> T) -> T {
        let st = self.lock();
        f(!st.tests.values().any(|e| e.run.status.is_active()))
    }

    /// Newest first.
    pub(crate) fn recent_tests<T>(
        &self,
        f: impl FnOnce(&mut dyn Iterator<Item = &TestRun>) -> T,
    ) -> T {
        let st = self.lock();
        let mut all: Vec<&TestRun> = st.tests.values().map(|e| &e.run).collect();
        all.sort_by_key(|r| std::cmp::Reverse(r.created_at_unix_ms));
        f(&mut all.into_iter())
    }

    /// Sends a message to a connected agent. False if it is not connected.
    pub(crate) fn send_to_agent(&self, id: &str, m: ToAgent) -> bool {
        let st = self.lock();
        st.agents
            .get(id)
            .and_then(|a| a.tx.as_ref())
            .is_some_and(|tx| tx.send(m).is_ok())
    }

    /// The test and its most recent `last` timeline points.
    pub(crate) fn test_with_recent(&self, id: &str, last: usize) -> Option<(TestRun, Vec<Tick>)> {
        let st = self.lock();
        let e = st.tests.get(id)?;
        let skip = e.timeline.len().saturating_sub(last);
        Some((e.run.clone(), e.timeline[skip..].to_vec()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_heatmaps_are_condensed_without_losing_requests() {
        assert_eq!(heatmap(&[]), None);
        assert_eq!(heatmap(&[(1.0, vec![])]), None);
        let samples: Vec<_> = (0..1000)
            .map(|i| (i as f64 + 1.0, vec![(20, 3), (30 + (i % 2) as u16, 1)]))
            .collect();
        let m = heatmap(&samples).unwrap();
        assert_eq!(m.until_secs.len(), 200);
        assert_eq!(m.until_secs.last(), Some(&1000.0));
        assert_eq!(m.edges_ms.len(), 32 - 20 + 1);
        assert_eq!(m.cells.iter().map(|c| c.2).sum::<u64>(), 4000);
        assert_eq!(m.cells[0], (0, 0, 15));
    }

    /// A script that never waits used to hold a controller thread for good. On a single
    /// thread that stopped everything, so this test runs on one.
    #[tokio::test]
    async fn a_looping_script_is_cut_off_while_the_controller_goes_on() {
        let cfg = sgrinder_engine::RunConfig {
            source: "function run() while true do end end".into(),
            chunk_name: "@script".into(),
            options: Options {
                vusers: 1,
                iterations: Some(1),
                duration: Duration::ZERO,
                graceful_stop: Duration::from_secs(1),
                ..Options::default()
            },
            script_env: ScriptEnv::default(),
            vu_id_offset: 0,
        };
        let run = tokio::spawn(run_apart(cfg, Duration::from_millis(500)));
        let start = Instant::now();
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(start.elapsed() < Duration::from_millis(400));
        assert!(run.await.unwrap().is_none());
        assert!(start.elapsed() < Duration::from_secs(3));
    }
}
