//! Security check of the servers a load test was aimed at.
//!
//! An agent usually sits right next to the tested server, so it sees what someone who got
//! into that network would see. After the test it looks at the settings that are visible
//! from there: open ports that neighbours rarely need, encryption, response headers, and
//! the versions the server tells. Safety rails:
//! - a person starts it, for servers of their own test, and says that they manage them or
//!   have permission. The AI assistant and MCP clients can only read the result;
//! - it never runs while any load test does, and gives way when one starts, so it can't
//!   change a measurement;
//! - it only looks: no passwords, no exploits, nothing but GET. Ports other than the
//!   tested one are only checked for being open, and only on private addresses;
//! - findings are things worth checking. Finding nothing is never called safe.

mod findings;
pub mod look;
mod targets;
mod tls;

pub use look::{Place, Site, SiteFacts};

use crate::api::{EnvVar, TestStatus};
use crate::discovery::{flaws, hints::Hint};
use crate::now_ms;
use crate::protocol::ToAgent;
use crate::server::App;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tokio::sync::oneshot;

/// Servers of one test that are checked.
const MAX_SITES: usize = 3;
/// The server gets a moment to finish what the load left behind.
const SETTLE: Duration = Duration::from_secs(3);

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CheckRequest {
    pub check_id: String,
    pub sites: Vec<Site>,
    /// Host names the test pinned to an address.
    pub hosts: Vec<(String, IpAddr)>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CheckStatus {
    Running,
    Done,
    Failed,
}

/// Kept with the test.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SecurityCheck {
    pub status: CheckStatus,
    pub started_at_unix_ms: u64,
    pub finished_at_unix_ms: Option<u64>,
    /// Name of the agent that looked.
    pub agent: Option<String>,
    pub error: Option<String>,
    pub sites: Vec<SiteResult>,
    /// Date of the list of known flaws that was used.
    pub flaws_date: Option<String>,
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
    /// `https://api.example.com`, as in the script.
    pub origin: String,
    pub address: Option<String>,
    pub place: Option<Place>,
    pub error: Option<String>,
    pub checked: Checked,
    pub findings: Vec<Hint>,
    pub flaws: Vec<flaws::Report>,
}

impl SecurityCheck {
    pub fn running() -> Self {
        Self {
            status: CheckStatus::Running,
            started_at_unix_ms: now_ms(),
            finished_at_unix_ms: None,
            agent: None,
            error: None,
            sites: vec![],
            flaws_date: None,
        }
    }

    pub fn is_running(&self) -> bool {
        self.status == CheckStatus::Running
    }

    pub fn fail(&mut self, why: impl Into<String>) {
        self.status = CheckStatus::Failed;
        self.error = Some(why.into());
        self.finished_at_unix_ms = Some(now_ms());
    }
}

type Answer = Result<Vec<SiteFacts>, String>;

struct Waiting {
    agent_id: String,
    answer: oneshot::Sender<Answer>,
}

/// Checks that agents are working on.
#[derive(Default)]
pub struct Checks {
    waiting: Mutex<HashMap<String, Waiting>>,
    seq: AtomicU64,
}

impl Checks {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Waiting>> {
        self.waiting.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub(crate) fn answer(&self, agent_id: &str, check_id: &str, result: Answer) {
        let mut w = self.lock();
        if w.get(check_id).is_some_and(|x| x.agent_id == agent_id) {
            if let Some(x) = w.remove(check_id) {
                let _ = x.answer.send(result);
            }
        }
    }

    pub(crate) fn agent_gone(&self, agent_id: &str) {
        let mut w = self.lock();
        let ids: Vec<String> = w
            .iter()
            .filter(|(_, x)| x.agent_id == agent_id)
            .map(|(id, _)| id.clone())
            .collect();
        for x in ids.iter().filter_map(|id| w.remove(id)) {
            let _ = x.answer.send(Err("The agent disconnected".into()));
        }
    }
}

/// Ends every check because a load test starts.
pub(crate) fn make_way(app: &App) {
    let all: Vec<(String, Waiting)> = app.security.lock().drain().collect();
    for (check_id, x) in all {
        app.send_to_agent(&x.agent_id, ToAgent::CancelSecurity { check_id });
        let _ = x.answer.send(Err(
            "Stopped so that it doesn't disturb a load test that started. Check again later".into(),
        ));
    }
}

/// The check that was asked for together with the test.
pub(crate) async fn after_test(app: Arc<App>, id: String, agents: Vec<String>) {
    let wanted = app.with_test(&id, |t, _| {
        t.security.as_ref().is_some_and(SecurityCheck::is_running)
    });
    if wanted == Some(true) {
        tokio::time::sleep(SETTLE).await;
        run(app, id, agents).await;
    }
}

/// Runs the check of a test whose `security` already says "running".
async fn run(app: Arc<App>, id: String, prefer: Vec<String>) {
    let res = ask_agent(&app, &id, &prefer).await;
    let list = app.discovery.flaws();
    app.with_test(&id, |t, _| {
        let Some(c) = &mut t.security else { return };
        match res {
            Ok((agent, sites)) => {
                c.status = CheckStatus::Done;
                c.finished_at_unix_ms = Some(now_ms());
                c.agent = Some(agent);
                c.flaws_date = Some(list.date.clone());
                c.sites = sites
                    .iter()
                    .map(|s| findings::judge(s, &list, now_ms() / 1000))
                    .collect();
            }
            Err(why) => c.fail(why),
        }
    });
    app.save_test(&id);
}

async fn ask_agent(
    app: &Arc<App>,
    id: &str,
    prefer: &[String],
) -> Result<(String, Vec<SiteFacts>), String> {
    let gone = "Test not found";
    let (sites, hosts) = app
        .with_test(id, |t, _| {
            let env = app.env.public();
            (
                targets::of_test(t, &env),
                crate::server::pinned_hosts(&t.config.target_hosts),
            )
        })
        .ok_or(gone)?;
    if sites.is_empty() {
        return Err("No server address that can be checked was found in the script".into());
    }
    let hosts = hosts.map_err(|e| format!("{e:#}"))?;
    let mut agents: Vec<_> = crate::server::list_agents(State(app.clone()))
        .await
        .0
        .into_iter()
        .filter(|a| a.approved && a.state == crate::api::AgentState::Ready)
        .filter(|a| app.discovery.can_check(&a.id))
        .collect();
    // One that ran the test: it surely reaches the server.
    agents.sort_by_key(|a| !prefer.contains(&a.id));
    let agent = agents.first().ok_or(
        "No agent can check security right now (it must be connected, idle, up to date and not started with --no-discovery)",
    )?;

    let check_id = format!(
        "check-{}-{}",
        now_ms(),
        app.security.seq.fetch_add(1, Ordering::Relaxed)
    );
    let limit = look::SITE_LIMIT * sites.len() as u32 + Duration::from_secs(10);
    let (tx, rx) = oneshot::channel();
    // Together with the look at the tests, so that a test starting right now either is
    // seen here or finds this check and ends it.
    let free = app
        .with_test(id, |_, active| {
            if !active {
                app.security.lock().insert(
                    check_id.clone(),
                    Waiting {
                        agent_id: agent.id.clone(),
                        answer: tx,
                    },
                );
            }
            !active
        })
        .ok_or(gone)?;
    if !free {
        return Err(BUSY.into());
    }
    let sent = app.send_to_agent(
        &agent.id,
        ToAgent::CheckSecurity {
            request: CheckRequest {
                check_id: check_id.clone(),
                sites,
                hosts,
            },
        },
    );
    let answer = if sent {
        tokio::time::timeout(limit, rx).await.ok()
    } else {
        None
    };
    app.security.lock().remove(&check_id);
    match answer.and_then(Result::ok) {
        Some(r) => r.map(|sites| (agent.name.clone(), sites)),
        None => {
            app.send_to_agent(&agent.id, ToAgent::CancelSecurity { check_id });
            Err("The agent didn't respond in time".into())
        }
    }
}

const BUSY: &str =
    "A load test is running. Check security after it ends so the measurements aren't disturbed";

/// Compact result for the AI tools.
pub fn for_tool(c: &SecurityCheck) -> Value {
    json!({
        "status": c.status, "error": c.error,
        "servers": c.sites.iter().map(|s| json!({
            "server": s.origin, "place": s.place, "error": s.error,
            "parts_checked": s.checked,
            "worth_checking": s.findings.iter().map(|h| json!({
                "level": h.level, "about": h.about(), "detail": h.detail,
            })).collect::<Vec<_>>(),
            "known_flaws": s.flaws.iter().map(|r| json!({
                "program": r.name, "version": r.version, "distribution": r.distro, "total": r.total,
                "used_in_real_attacks": r.exploited, "worst": r.worst, "fixed_in_version": r.fixed_in,
            })).collect::<Vec<_>>(),
        })).collect::<Vec<_>>(),
        "note": "Settings that were visible from the agent. Not a security audit: no finding doesn't mean safe",
    })
}

// ── HTTP API ───────────────────────────────────────────────────────────

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/tests/{id}/security", get(get_check).post(post_check))
        .route("/api/security/targets", post(post_targets))
}

fn bad(status: StatusCode, msg: &str) -> Response {
    (status, Json(json!({ "error": msg }))).into_response()
}

fn view(app: &App, id: &str) -> Response {
    let env = app.env.public();
    match app.with_test(
        id,
        |t, _| json!({ "check": t.security, "targets": origins(&targets::of_test(t, &env)) }),
    ) {
        Some(v) => Json(v).into_response(),
        None => bad(StatusCode::NOT_FOUND, "Test not found"),
    }
}

fn origins(sites: &[Site]) -> Vec<&str> {
    sites.iter().map(|s| s.origin.as_str()).collect()
}

async fn get_check(State(app): State<Arc<App>>, Path(id): Path<String>) -> Response {
    view(&app, &id)
}

#[derive(Deserialize)]
struct CheckBody {
    /// The person manages these servers or has permission to check them.
    confirmed: bool,
}

async fn post_check(
    State(app): State<Arc<App>>,
    Path(id): Path<String>,
    Json(b): Json<CheckBody>,
) -> Response {
    if !b.confirmed {
        return bad(
            StatusCode::BAD_REQUEST,
            "Confirm that you manage the server or have permission to check it",
        );
    }
    let started = app.with_test(&id, |t, active| {
        if active {
            return Err(BUSY);
        }
        if t.security.as_ref().is_some_and(SecurityCheck::is_running) {
            return Err("A security check is already running");
        }
        if !matches!(
            t.status,
            TestStatus::Finished | TestStatus::Stopped | TestStatus::Failed
        ) {
            return Err("Run the test first");
        }
        t.security = Some(SecurityCheck::running());
        let used = t.report.iter().flat_map(|r| &r.monitors);
        Ok(used.map(|m| m.name.clone()).collect::<Vec<_>>())
    });
    match started {
        None => bad(StatusCode::NOT_FOUND, "Test not found"),
        Some(Err(why)) => bad(StatusCode::CONFLICT, why),
        Some(Ok(agents)) => {
            tokio::spawn(run(app.clone(), id.clone(), agents));
            view(&app, &id)
        }
    }
}

#[derive(Deserialize)]
struct TargetsBody {
    content: String,
    #[serde(default)]
    env: Vec<EnvVar>,
}

/// Which servers a check after a test with this script would look at.
async fn post_targets(State(app): State<Arc<App>>, Json(b): Json<TargetsBody>) -> Json<Value> {
    let sites = targets::of_script(&b.content, &b.env, &app.env.public());
    Json(json!({ "targets": origins(&sites) }))
}
