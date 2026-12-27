//! Security check of a server.
//!
//! An agent usually sits right next to the servers it tests, so it sees what someone who
//! got into that network would see. A check has nothing to do with a load test: a person
//! names one server, and an agent looks at the settings that are visible from there: open
//! ports that neighbours rarely need, encryption, response headers, and the versions the
//! server tells. Safety rails:
//! - a person starts it, one server at a time, and says that they manage it or have
//!   permission. The AI assistant and MCP clients can only read the results;
//! - it never runs while a load test does, and gives way when one starts, so it can't
//!   change a measurement;
//! - it only looks: no passwords, no exploits, nothing but GET. Ports other than the
//!   named one are only checked for being open, and only on private addresses;
//! - findings are things worth checking. Finding nothing is never called safe.

mod findings;
pub mod look;
pub(crate) mod targets;
pub(crate) mod tls;

pub use look::{Place, Site, SiteFacts};

use crate::api::{AgentState, TestRun};
use crate::assistant::store::write_private;
use crate::discovery::{flaws, hints::Hint, hints::Level, net::is_loopback};
use crate::now_ms;
use crate::protocol::ToAgent;
use crate::server::App;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tokio::sync::oneshot;

/// Tests whose servers are suggested, newest first.
const RECENT_TESTS: usize = 30;
const MAX_SUGGESTIONS: usize = 6;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CheckRequest {
    pub check_id: String,
    pub site: Site,
    /// Connect to this address instead of looking up the name.
    pub ip: Option<IpAddr>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CheckStatus {
    Running,
    Done,
    Failed,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SecurityCheck {
    /// Time and a counter, so that ids sort from old to new.
    pub id: String,
    pub site: Site,
    pub ip: Option<IpAddr>,
    pub status: CheckStatus,
    pub started_at_unix_ms: u64,
    pub finished_at_unix_ms: Option<u64>,
    /// Name of the agent that looks.
    pub agent: String,
    pub error: Option<String>,
    pub result: Option<SiteResult>,
}

/// Which parts could be checked. What is `false` was not looked at.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Checked {
    pub doors: bool,
    pub encryption: bool,
    pub web: bool,
    pub version: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SiteResult {
    pub address: String,
    pub place: Place,
    pub checked: Checked,
    pub findings: Vec<Hint>,
    pub flaws: Vec<flaws::Report>,
}

impl SecurityCheck {
    fn fail(&mut self, why: impl Into<String>) {
        self.status = CheckStatus::Failed;
        self.error = Some(why.into());
        self.finished_at_unix_ms = Some(now_ms());
    }

    fn summary(&self) -> Value {
        let found = self.result.iter().flat_map(|r| &r.findings);
        json!({
            "id": self.id, "origin": self.site.origin, "status": self.status,
            "started_at_unix_ms": self.started_at_unix_ms, "agent": self.agent, "error": self.error,
            "to_check": found.clone().filter(|h| h.level == Level::Check).count(),
            "found": found.count(),
        })
    }
}

type Answer = Result<Box<SiteFacts>, String>;

struct Waiting {
    check_id: String,
    agent_id: String,
    answer: oneshot::Sender<Answer>,
}

#[derive(Default)]
struct Inner {
    checks: BTreeMap<String, SecurityCheck>,
    /// The check an agent is working on. One at a time is enough and gentle.
    waiting: Option<Waiting>,
    seq: u64,
}

/// All checks, kept in `security/` of the data folder.
pub struct Checks {
    inner: Mutex<Inner>,
    dir: Option<PathBuf>,
}

impl Checks {
    pub(crate) fn open(data_dir: Option<&std::path::Path>) -> Self {
        let dir = data_dir.map(|d| d.join("security"));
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
            match read.and_then(|b| serde_json::from_slice::<SecurityCheck>(&b).ok()) {
                Some(mut c) => {
                    if c.status == CheckStatus::Running {
                        c.fail("Interrupted because the controller restarted");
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

    fn save(&self, c: &SecurityCheck) {
        let Some(dir) = &self.dir else { return };
        let path = dir.join(format!("{}.json", c.id));
        let res = serde_json::to_vec(c)
            .map_err(anyhow::Error::from)
            .and_then(|b| write_private(&path, &b));
        if let Err(e) = res {
            eprintln!("cannot save {}: {e}", path.display());
        }
    }

    /// Takes the check that is waiting, if it is the one meant.
    fn take(&self, which: impl Fn(&Waiting) -> bool) -> Option<Waiting> {
        self.lock().waiting.take_if(|w| which(w))
    }

    pub(crate) fn answer(&self, agent_id: &str, check_id: &str, result: Answer) {
        if let Some(w) = self.take(|w| w.check_id == check_id && w.agent_id == agent_id) {
            let _ = w.answer.send(result);
        }
    }

    pub(crate) fn agent_gone(&self, agent_id: &str) {
        if let Some(w) = self.take(|w| w.agent_id == agent_id) {
            let _ = w.answer.send(Err("The agent disconnected".into()));
        }
    }
}

/// Ends a running check because a load test starts.
pub(crate) fn make_way(app: &App) {
    if let Some(w) = app.security.take(|_| true) {
        app.send_to_agent(
            &w.agent_id,
            ToAgent::CancelSecurity {
                check_id: w.check_id,
            },
        );
        let _ = w.answer.send(Err(
            "Stopped so that it doesn't disturb a load test that started. Check again later".into(),
        ));
    }
}

/// Waits for the agent's answer and writes down what it means.
async fn finish(app: Arc<App>, id: String, agent_id: String, rx: oneshot::Receiver<Answer>) {
    let limit = look::SITE_LIMIT + Duration::from_secs(10);
    let answer = match tokio::time::timeout(limit, rx).await {
        Ok(Ok(a)) => a,
        _ => {
            app.security.take(|w| w.check_id == id);
            app.send_to_agent(
                &agent_id,
                ToAgent::CancelSecurity {
                    check_id: id.clone(),
                },
            );
            Err("The agent didn't respond in time".into())
        }
    };
    let result = answer.map(|f| findings::judge(&f, &app.discovery.flaws(), now_ms() / 1000));
    let mut st = app.security.lock();
    let Some(c) = st.checks.get_mut(&id) else {
        return;
    };
    match result {
        Ok(r) => {
            c.status = CheckStatus::Done;
            c.finished_at_unix_ms = Some(now_ms());
            c.result = Some(r);
        }
        Err(why) => c.fail(why),
    }
    app.security.save(c);
}

/// A server that a load test was aimed at, as a starting point for a check.
#[derive(Serialize, Clone, Debug)]
pub(crate) struct Suggestion {
    /// Origin and page, as it goes into the address field.
    address: String,
    /// The address the test pinned the name to.
    ip: Option<IpAddr>,
    test_id: String,
    test_name: String,
    #[serde(skip)]
    origin: String,
    #[serde(skip)]
    agents: Vec<String>,
}

pub(crate) fn suggestions(app: &App, test: Option<&str>) -> Vec<Suggestion> {
    let env = app.env.public();
    app.recent_tests(|all| {
        let mut out: Vec<Suggestion> = vec![];
        let run = |t: &&TestRun| t.report.is_some() && test.is_none_or(|id| t.id == id);
        for t in all.filter(run).take(RECENT_TESTS) {
            let pins = crate::server::pinned_hosts(&t.config.target_hosts).unwrap_or_default();
            for site in targets::of_test(t, &env) {
                if out.iter().any(|s| s.origin == site.origin) {
                    continue;
                }
                let host = site.host();
                let used = t.report.iter().flat_map(|r| &r.monitors);
                out.push(Suggestion {
                    address: format!("{}{}", site.origin, site.path.as_deref().unwrap_or("")),
                    ip: pins.iter().find(|(n, _)| *n == host).map(|(_, ip)| *ip),
                    test_id: t.id.clone(),
                    test_name: t.name.clone(),
                    agents: used.map(|m| m.name.clone()).collect(),
                    origin: site.origin,
                });
            }
        }
        out.truncate(MAX_SUGGESTIONS);
        out
    })
}

/// Agents that can check right now: id and name.
pub(crate) async fn ready_agents(
    app: &Arc<App>,
    able: impl Fn(&str) -> bool,
) -> Vec<(String, String)> {
    crate::server::list_agents(State(app.clone()))
        .await
        .0
        .into_iter()
        .filter(|a| a.approved && a.state == AgentState::Ready)
        .filter(|a| able(&a.id))
        .map(|a| (a.id, a.name))
        .collect()
}

const BUSY: &str =
    "A load test is running. Check security after it ends so the measurements aren't disturbed";

/// For the AI tools, which can only read: one check, or the latest ones.
pub fn for_tool(app: &App, id: Option<&str>) -> Result<Value, String> {
    let st = app.security.lock();
    let Some(id) = id else {
        let list = st.checks.values().rev().take(20);
        return Ok(json!(list.map(SecurityCheck::summary).collect::<Vec<_>>()));
    };
    let c = st.checks.get(id).ok_or("Security check not found")?;
    let mut v = c.summary();
    if let Some(r) = &c.result {
        v["place"] = json!(r.place);
        v["parts_checked"] = json!(r.checked);
        v["worth_checking"] = r
            .findings
            .iter()
            .map(|h| json!({ "level": h.level, "about": h.about(), "detail": h.detail }))
            .collect();
        v["known_flaws"] = r
            .flaws
            .iter()
            .map(|r| {
                json!({
                    "program": r.name, "version": r.version, "distribution": r.distro, "total": r.total,
                    "used_in_real_attacks": r.exploited, "worst": r.worst, "fixed_in_version": r.fixed_in,
                })
            })
            .collect();
        v["note"] = json!("Settings that were visible from the agent. Not a security audit: no finding doesn't mean safe");
    }
    Ok(v)
}

// ── HTTP API ───────────────────────────────────────────────────────────

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/security", get(list_checks).post(post_check))
        .route("/api/security/options", get(get_options))
        .route("/api/security/{id}", get(get_check).delete(delete_check))
}

fn bad(status: StatusCode, msg: &str) -> Response {
    (status, Json(json!({ "error": msg }))).into_response()
}

const NOT_FOUND: &str = "Security check not found";

async fn list_checks(State(app): State<Arc<App>>) -> Json<Value> {
    let st = app.security.lock();
    let list = st.checks.values().rev().map(SecurityCheck::summary);
    Json(list.collect())
}

async fn get_check(State(app): State<Arc<App>>, Path(id): Path<String>) -> Response {
    match app.security.lock().checks.get(&id) {
        Some(c) => Json(c).into_response(),
        None => bad(StatusCode::NOT_FOUND, NOT_FOUND),
    }
}

async fn delete_check(State(app): State<Arc<App>>, Path(id): Path<String>) -> Response {
    let mut st = app.security.lock();
    match st.checks.get(&id) {
        None => bad(StatusCode::NOT_FOUND, NOT_FOUND),
        Some(c) if c.status == CheckStatus::Running => {
            bad(StatusCode::CONFLICT, "Wait until the check has ended")
        }
        Some(_) => {
            st.checks.remove(&id);
            if let Some(d) = &app.security.dir {
                let _ = std::fs::remove_file(d.join(format!("{id}.json")));
            }
            StatusCode::NO_CONTENT.into_response()
        }
    }
}

#[derive(Deserialize)]
struct OptionsQuery {
    /// Only the servers of this test.
    test: Option<String>,
}

/// What the form offers: servers of recent tests, and who can check right now.
async fn get_options(State(app): State<Arc<App>>, Query(q): Query<OptionsQuery>) -> Json<Value> {
    let agents = ready_agents(&app, |id| app.discovery.can_check(id)).await;
    Json(json!({
        "servers": suggestions(&app, q.test.as_deref()),
        "agents": agents.iter().map(|(id, name)| json!({
            "id": id, "name": name, "localhost": app.discovery.localhost_is_computer(id),
        })).collect::<Vec<_>>(),
        "load_test_running": app.idle(|idle| !idle),
    }))
}

#[derive(Deserialize)]
struct CheckBody {
    address: String,
    /// Connect to this IP instead of looking up the name.
    #[serde(default)]
    ip: Option<String>,
    /// `None`: one that tested this server before, or any.
    #[serde(default)]
    agent_id: Option<String>,
    /// The person manages this server or has permission to check it.
    confirmed: bool,
}

async fn post_check(State(app): State<Arc<App>>, Json(b): Json<CheckBody>) -> Response {
    if !b.confirmed {
        return bad(
            StatusCode::BAD_REQUEST,
            "Confirm that you manage the server or have permission to check it",
        );
    }
    let site = match targets::typed(&b.address) {
        Ok(s) => s,
        Err(why) => return bad(StatusCode::BAD_REQUEST, why),
    };
    let ip = match b.ip.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        None => None,
        Some(s) => match s.parse::<IpAddr>() {
            Ok(ip) => Some(ip),
            Err(_) => return bad(StatusCode::BAD_REQUEST, "The IP address is not valid"),
        },
    };
    let agents = ready_agents(&app, |id| app.discovery.can_check(id)).await;
    let agent = match b.agent_id.filter(|a| !a.is_empty()) {
        Some(id) => agents.into_iter().find(|a| a.0 == id),
        None => {
            // One that tested this server surely reaches it.
            let known: Vec<String> = suggestions(&app, None)
                .into_iter()
                .filter(|s| s.origin == site.origin)
                .flat_map(|s| s.agents)
                .collect();
            let asked = ip.map_or_else(|| site.host(), |ip| ip.to_string());
            let d = &app.discovery;
            // `localhost` is a question of where the agent runs: on the computer itself,
            // in a container that reaches it, or neither.
            let far = |id: &str| match is_loopback(&asked) {
                true if d.localhost_is_computer(id) => 0,
                true if d.reaches_computer(id) => 1,
                true => 2,
                false => 0,
            };
            agents
                .into_iter()
                .min_by_key(|a| (far(&a.0), !known.contains(&a.1)))
        }
    };

    let (tx, rx) = oneshot::channel();
    // Together with the look at the tests, so that a test starting right now either is seen
    // here or finds this check and ends it.
    let made = app.idle(|idle| {
        if !idle {
            return Err(BUSY);
        }
        let (agent_id, agent) = agent.ok_or(
            "No agent can check security right now (it must be connected, idle, up to date and not started with --no-discovery)",
        )?;
        let mut st = app.security.lock();
        if st.checks.values().any(|c| c.status == CheckStatus::Running) {
            return Err("A security check is already running");
        }
        st.seq += 1;
        let c = SecurityCheck {
            id: format!("{}-{}", now_ms(), st.seq),
            site,
            ip,
            status: CheckStatus::Running,
            started_at_unix_ms: now_ms(),
            finished_at_unix_ms: None,
            agent,
            error: None,
            result: None,
        };
        st.waiting = Some(Waiting {
            check_id: c.id.clone(),
            agent_id: agent_id.clone(),
            answer: tx,
        });
        st.checks.insert(c.id.clone(), c.clone());
        app.security.save(&c);
        Ok((agent_id, c))
    });
    let (agent_id, c) = match made {
        Ok(x) => x,
        Err(why) => return bad(StatusCode::CONFLICT, why),
    };
    let request = CheckRequest {
        check_id: c.id.clone(),
        site: c.site.clone(),
        ip: c.ip,
    };
    if !app.send_to_agent(&agent_id, ToAgent::CheckSecurity { request }) {
        app.security.agent_gone(&agent_id);
    }
    tokio::spawn(finish(app.clone(), c.id.clone(), agent_id, rx));
    Json(c).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Checks outlive a restart, and one that was running then has failed.
    #[test]
    fn a_restart_ends_a_running_check() {
        let dir = std::env::temp_dir().join(format!("sgrinder-security-{}", std::process::id()));
        let c = SecurityCheck {
            id: "1-1".into(),
            site: targets::typed("https://shop.test").unwrap(),
            ip: None,
            status: CheckStatus::Running,
            started_at_unix_ms: 1,
            finished_at_unix_ms: None,
            agent: "a".into(),
            error: None,
            result: None,
        };
        Checks::open(Some(&dir)).save(&c);
        for _ in 0..2 {
            let again = Checks::open(Some(&dir));
            let c = again.lock().checks["1-1"].clone();
            assert_eq!(c.status, CheckStatus::Failed);
            assert_eq!(c.site.origin, "https://shop.test");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
