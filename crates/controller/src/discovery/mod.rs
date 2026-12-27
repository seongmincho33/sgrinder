//! Nearby-server discovery: an agent looks around its own private network for HTTP
//! services and the controller suggests targets and starter scripts.
//!
//! Works the same on any cloud (AWS, GCP, NCP, on-premises) because it needs no cloud
//! API: the agent reads its own interface addresses, then gently probes common web
//! ports. Safety rails:
//! - off until someone turns it on in the UI (the flag is kept in `<data>/discovery.json`);
//! - only private IPv4 ranges no wider than /22, checked by the controller *and* the agent,
//!   plus the computer the agent runs on, whose address the agent works out by itself;
//! - every scan is started by a person (UI form, or an AI tool call they approve);
//! - an agent started with `--no-discovery` refuses scans;
//! - an agent never scans while it runs a load test;
//! - a scan only looks: no logins, no exploits, no request that changes anything. Security
//!   hints ([`hints`]) come from what the scan sees anyway, and a person picks the target.

pub mod flaws;
pub mod hints;
pub mod net;
pub mod presence;
pub mod recommend;
pub mod scan;

use crate::api::{Agent, AgentState};
use crate::now_ms;
use crate::protocol::ToAgent;
use crate::server::App;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use net::{check_scan_range, NetInfo};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tokio::sync::oneshot;

// ── wire types (agent ⇄ controller) ────────────────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ScanRequest {
    pub scan_id: String,
    pub cidr: String,
    pub ports: Vec<u16>,
    /// TCP connection attempts per second.
    pub rate: u32,
    /// Also look at the computer the agent runs on. `cidr` may then be empty.
    #[serde(default)]
    pub this_computer: bool,
}

/// Who can reach a service, as far as the agent can tell.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Reach {
    /// Answers on the network.
    #[default]
    Network,
    /// Only listens on 127.0.0.1.
    LocalOnly,
    /// On the computer that runs Docker. From inside a container it can't be told whether
    /// others reach it too.
    DockerHost,
    /// On a container network the agent is part of.
    Docker,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AgentEvent {
    /// Sent once after connecting.
    Networks {
        networks: Vec<NetInfo>,
        allowed: bool,
        /// Addresses of the computer the agent runs on. `None`: an agent too old to scan it.
        #[serde(default)]
        computer: Option<Vec<String>>,
        /// Can check the security of a server.
        #[serde(default)]
        can_check: bool,
        /// Can check the connection to a server.
        #[serde(default)]
        can_connect: bool,
    },
    Progress {
        scan_id: String,
        /// "connect" (port check) or "http" (reading what answers).
        phase: String,
        done: u64,
        total: u64,
        open: u64,
    },
    Found {
        scan_id: String,
        service: Box<Service>,
    },
    /// Sent once after the port check of a network.
    Presence { scan_id: String, presence: Presence },
    Done {
        scan_id: String,
        error: Option<String>,
        cancelled: bool,
    },
    /// Answers `ToAgent::CountNeighbors`.
    Neighbors { request_id: String, known: Known },
    /// Answers `ToAgent::PublicAddress`.
    PublicAddress {
        request_id: String,
        address: Option<std::net::IpAddr>,
    },
}

/// How many devices a computer already knows on its network, or why it can't tell.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "result", rename_all = "snake_case")]
pub enum Known {
    Counted {
        /// Without this computer and the router.
        devices: u64,
        /// An address that looks like a router was among them.
        router: bool,
    },
    /// The agent only sees its container network.
    Container,
    NoNetwork,
    /// The system didn't hand out its list.
    Unreadable,
}

/// Which devices are on a network, and what looks blocked. See [`presence`].
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Presence {
    /// Every other device that is certainly there.
    pub devices: Vec<Device>,
    /// Addresses that may be empty or blocked: the agent can't tell.
    pub unknown: u64,
    /// Those of them for which a router on the way said "no way" or "not allowed".
    pub unreachable: u64,
    /// The agent's computer is itself part of the scanned network.
    pub on_link: bool,
    /// Something in between seems to refuse for everyone, so refusals were ignored.
    pub unreliable: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Device {
    pub host: String,
    pub evidence: Evidence,
    pub reach: Reach,
    /// Ports that said "nothing listens here".
    pub closed: Vec<u16>,
    /// Ports where a firewall said "not allowed".
    pub rejected: Vec<u16>,
    /// Ports that said nothing at all.
    pub silent: Vec<u16>,
}

/// How the agent knows that a device exists.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Evidence {
    Open,
    /// It refused a connection.
    Refused,
    /// The agent's computer knows its hardware address, but no port answered.
    Neighbor,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Service {
    pub host: String,
    pub port: u16,
    /// "http" or "https"; empty when nothing HTTP answered.
    pub scheme: String,
    pub base_url: String,
    /// Status of `GET /`.
    pub status: Option<u16>,
    pub server: Option<String>,
    pub title: Option<String>,
    pub content_type: Option<String>,
    pub latency_ms: Option<f64>,
    /// Health-check paths that answered 2xx.
    pub health: Vec<PathProbe>,
    pub openapi: Option<ApiDoc>,
    pub error: Option<String>,
    /// One of the scanning agent's own addresses.
    pub is_self: bool,
    /// Runs on the same computer as the agent.
    #[serde(default)]
    pub this_computer: bool,
    #[serde(default)]
    pub reach: Reach,
    /// Management pages a Spring Boot server lists under `/actuator`.
    #[serde(default)]
    pub actuator: Vec<String>,
    /// Programs that told their version.
    #[serde(default)]
    pub software: Vec<flaws::Software>,
}

impl Service {
    /// A port that is open and about which nothing else is known yet.
    pub fn new(host: String, port: u16) -> Self {
        Self {
            host,
            port,
            scheme: String::new(),
            base_url: String::new(),
            status: None,
            server: None,
            title: None,
            content_type: None,
            latency_ms: None,
            health: vec![],
            openapi: None,
            error: None,
            is_self: false,
            this_computer: false,
            reach: Reach::Network,
            actuator: vec![],
            software: vec![],
        }
    }

    /// What the list of known flaws says about each program that told its version.
    pub(crate) fn reports(&self, list: &flaws::FlawList) -> Vec<flaws::Report> {
        let mut software = self.software.clone();
        // An agent from before this was added sends only the header.
        if let Some(h) = &self.server {
            flaws::merge(&mut software, flaws::from_header(h));
        }
        software.iter().filter_map(|x| list.report(x)).collect()
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PathProbe {
    pub path: String,
    pub status: u16,
    pub latency_ms: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ApiDoc {
    /// Where the document was found, e.g. `/v3/api-docs`.
    pub source: String,
    /// "3.0.1", "2.0", ...
    pub spec: String,
    pub title: Option<String>,
    pub version: Option<String>,
    pub total_endpoints: usize,
    pub endpoints: Vec<Endpoint>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Endpoint {
    pub method: String,
    pub path: String,
    pub summary: Option<String>,
    /// Needs a path parameter, a required query parameter or a body.
    pub needs_input: bool,
}

// ── controller state ───────────────────────────────────────────────────

/// A running scan that has said nothing for this long is given up.
const SILENCE_LIMIT: Duration = Duration::from_secs(20);
const KEEP_SCANS: usize = 10;

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum ScanStatus {
    Running,
    Done,
    Failed,
    Cancelled,
}

#[derive(Serialize, Clone, Debug)]
pub struct Scan {
    pub id: String,
    pub agent_id: String,
    /// Empty when only the agent's computer is scanned.
    pub cidr: String,
    pub this_computer: bool,
    pub ports: Vec<u16>,
    pub rate: u32,
    pub hosts: u64,
    pub status: ScanStatus,
    pub error: Option<String>,
    pub started_at_unix_ms: u64,
    pub finished_at_unix_ms: Option<u64>,
    pub phase: String,
    pub done: u64,
    pub total: u64,
    pub open: u64,
    pub services: Vec<Service>,
    /// `None`: the scan is not that far, no network was scanned, or the agent is too old.
    pub presence: Option<Presence>,
    #[serde(skip)]
    last_event: Option<Instant>,
}

struct AgentNet {
    networks: Vec<NetInfo>,
    allowed: bool,
    computer: Option<Vec<String>>,
    can_check: bool,
    can_connect: bool,
}

#[derive(Default, Serialize, Deserialize)]
struct Saved {
    enabled: bool,
}

struct DState {
    enabled: bool,
    agents: HashMap<String, AgentNet>,
    scans: Vec<Scan>,
    seq: u64,
    /// Who waits for an answer to a question, by (agent, request).
    asking: HashMap<(String, String), oneshot::Sender<AgentEvent>>,
    flaws: Arc<flaws::FlawList>,
}

pub struct Discovery {
    st: Mutex<DState>,
    file: Option<PathBuf>,
    /// A list of known flaws fetched after this version was built.
    flaws_file: Option<PathBuf>,
    fetching: tokio::sync::Mutex<()>,
}

impl Discovery {
    pub fn open(data_dir: Option<&std::path::Path>) -> Self {
        let file = data_dir.map(|d| d.join("discovery.json"));
        let saved: Saved = file
            .as_ref()
            .and_then(|f| std::fs::read(f).ok())
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        let flaws_file = data_dir.map(|d| d.join("known-flaws.json"));
        let mut list = flaws::FlawList::built_in();
        let fetched = flaws_file
            .as_ref()
            .and_then(|f| std::fs::read(f).ok())
            .and_then(|b| flaws::FlawList::parse(&b));
        if let Some(f) = fetched.filter(|f| f.date > list.date) {
            list = f;
        }
        Self {
            st: Mutex::new(DState {
                enabled: saved.enabled,
                agents: HashMap::new(),
                scans: vec![],
                seq: 0,
                asking: HashMap::new(),
                flaws: Arc::new(list),
            }),
            file,
            flaws_file,
            fetching: Default::default(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, DState> {
        let mut st = self.st.lock().unwrap_or_else(|p| p.into_inner());
        // Give up on scans whose agent went quiet (disconnected, or too old to scan).
        for s in st.scans.iter_mut() {
            if s.status == ScanStatus::Running
                && s.last_event.is_some_and(|t| t.elapsed() > SILENCE_LIMIT)
            {
                s.status = ScanStatus::Failed;
                s.finished_at_unix_ms = Some(now_ms());
                s.error = Some(
                    "The agent didn't respond. It may be disconnected, or an older version that can't scan".into(),
                );
            }
        }
        st
    }

    /// Whether an agent can check the security of a server, and agreed to.
    pub(crate) fn can_check(&self, agent_id: &str) -> bool {
        let st = self.lock();
        st.agents
            .get(agent_id)
            .is_some_and(|n| n.allowed && n.can_check)
    }

    /// Whether an agent is new enough to check a connection. That is no scan: it is one
    /// address that a person named, as in a load test.
    pub(crate) fn can_connect(&self, agent_id: &str) -> bool {
        self.lock()
            .agents
            .get(agent_id)
            .is_some_and(|n| n.can_connect)
    }

    /// Whether `localhost` on this agent is the computer it runs on, not a container.
    pub(crate) fn localhost_is_computer(&self, agent_id: &str) -> bool {
        self.computer_of(agent_id)
            .iter()
            .any(|a| net::is_loopback(a))
    }

    /// Whether the agent reaches the computer it runs on, from a container too.
    pub(crate) fn reaches_computer(&self, agent_id: &str) -> bool {
        !self.computer_of(agent_id).is_empty()
    }

    fn computer_of(&self, agent_id: &str) -> Vec<String> {
        let st = self.lock();
        let n = st.agents.get(agent_id);
        n.and_then(|n| n.computer.clone()).unwrap_or_default()
    }

    pub(crate) fn flaws(&self) -> Arc<flaws::FlawList> {
        self.lock().flaws.clone()
    }

    pub fn enabled(&self) -> bool {
        self.lock().enabled
    }

    fn set_enabled(&self, on: bool) -> Result<(), String> {
        self.lock().enabled = on;
        if let Some(f) = &self.file {
            std::fs::write(
                f,
                serde_json::to_vec(&Saved { enabled: on }).unwrap_or_default(),
            )
            .map_err(|e| format!("Couldn't save the settings: {e}"))?;
        }
        Ok(())
    }

    /// An agent's message about discovery.
    pub fn on_event(&self, agent_id: &str, ev: AgentEvent) {
        let mut st = self.lock();
        let scan = |st: &mut DState, id: &str| -> Option<usize> {
            st.scans.iter().position(|s| {
                s.id == id && s.agent_id == agent_id && s.status == ScanStatus::Running
            })
        };
        match ev {
            AgentEvent::Networks {
                networks,
                allowed,
                computer,
                can_check,
                can_connect,
            } => {
                st.agents.insert(
                    agent_id.to_string(),
                    AgentNet {
                        networks,
                        allowed,
                        computer,
                        can_check,
                        can_connect,
                    },
                );
            }
            AgentEvent::Progress {
                scan_id,
                phase,
                done,
                total,
                open,
            } => {
                if let Some(i) = scan(&mut st, &scan_id) {
                    let s = &mut st.scans[i];
                    s.phase = phase;
                    s.done = done;
                    s.total = total;
                    s.open = s.open.max(open);
                    s.last_event = Some(Instant::now());
                }
            }
            AgentEvent::Found { scan_id, service } => {
                if let Some(i) = scan(&mut st, &scan_id) {
                    let s = &mut st.scans[i];
                    s.services.push(*service);
                    s.services.sort_by(|a, b| {
                        let ip = |x: &str| x.parse::<std::net::Ipv4Addr>().ok();
                        (ip(&a.host), a.port).cmp(&(ip(&b.host), b.port))
                    });
                    s.last_event = Some(Instant::now());
                }
            }
            AgentEvent::Presence { scan_id, presence } => {
                if let Some(i) = scan(&mut st, &scan_id) {
                    let s = &mut st.scans[i];
                    s.presence = Some(presence);
                    s.last_event = Some(Instant::now());
                }
            }
            AgentEvent::Neighbors { ref request_id, .. }
            | AgentEvent::PublicAddress { ref request_id, .. } => {
                let key = (agent_id.to_string(), request_id.clone());
                if let Some(tx) = st.asking.remove(&key) {
                    let _ = tx.send(ev);
                }
            }
            AgentEvent::Done {
                scan_id,
                error,
                cancelled,
            } => {
                if let Some(i) = scan(&mut st, &scan_id) {
                    let s = &mut st.scans[i];
                    s.status = if cancelled {
                        ScanStatus::Cancelled
                    } else if error.is_some() {
                        ScanStatus::Failed
                    } else {
                        ScanStatus::Done
                    };
                    if s.status == ScanStatus::Done {
                        s.phase = "http".into();
                        s.done = s.total;
                    }
                    s.error = error;
                    s.finished_at_unix_ms = Some(now_ms());
                }
            }
        }
    }

    /// The agent's socket closed.
    pub fn agent_gone(&self, agent_id: &str) {
        let mut st = self.lock();
        for s in st.scans.iter_mut() {
            if s.agent_id == agent_id && s.status == ScanStatus::Running {
                s.status = ScanStatus::Failed;
                s.error = Some("The agent disconnected".into());
                s.finished_at_unix_ms = Some(now_ms());
            }
        }
    }
}

// ── planning and starting a scan ───────────────────────────────────────

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Scope {
    /// Only the computer the agent runs on.
    Computer,
    /// That computer and a private range.
    Network,
}

#[derive(Deserialize, Default, Debug)]
#[serde(deny_unknown_fields)]
pub struct ScanInput {
    /// Left out: the network when a range is given, else only the agent's computer, so
    /// that nobody looks around a network without having asked for it.
    pub scope: Option<Scope>,
    pub agent_id: Option<String>,
    pub cidr: Option<String>,
    pub ports: Option<Vec<u16>>,
}

#[derive(Serialize, Debug)]
pub struct Plan {
    pub agent_id: String,
    pub agent_name: String,
    /// Empty when only the agent's computer is scanned.
    pub cidr: String,
    pub this_computer: bool,
    pub hosts: u64,
    pub ports: Vec<u16>,
    pub rate: u32,
    /// Rough length of the port check in seconds.
    pub estimated_secs: u64,
    pub own_addrs: Vec<String>,
}

fn agent_view(a: &Agent, n: Option<&AgentNet>) -> Value {
    json!({
        "id": a.id, "name": a.name, "host": a.host, "region": a.region, "state": a.state,
        "approved": a.approved,
        "supported": n.is_some(),
        "allowed": n.is_some_and(|n| n.allowed),
        "computer": n.and_then(|n| n.computer.clone()),
        "networks": n.map(|n| n.networks.clone()).unwrap_or_default(),
    })
}

impl ScanInput {
    pub fn scope(&self) -> Scope {
        self.scope.unwrap_or(match self.cidr {
            Some(_) => Scope::Network,
            None => Scope::Computer,
        })
    }
}

/// Works out what a scan would do, or why it cannot run.
pub async fn plan(app: &Arc<App>, i: &ScanInput) -> Result<Plan, String> {
    let d = &app.discovery;
    if !d.enabled() {
        return Err(
            "Nearby server scan is off. Turn it on first under [Find nearby servers] on the Agents page"
                .into(),
        );
    }
    let agents = crate::server::list_agents(State(app.clone())).await.0;
    let st = d.lock();
    let usable = |a: &&Agent| {
        a.approved
            && a.state == AgentState::Ready
            && st.agents.get(&a.id).is_some_and(|n| n.allowed)
    };
    let agent = match &i.agent_id {
        Some(id) => agents
            .iter()
            .find(|a| &a.id == id)
            .ok_or_else(|| format!("No such agent: {id}"))?,
        // One on a real network first: a container only sees other containers.
        None => agents
            .iter()
            .filter(usable)
            .min_by_key(|a| {
                !st.agents
                    .get(&a.id)
                    .is_some_and(|n| n.networks.iter().any(|n| n.private && !n.container))
            })
            .ok_or("No agent can scan right now (a connected, idle agent is needed)")?,
    };
    let net = st
        .agents
        .get(&agent.id)
        .ok_or("This agent is an older version that can't scan. Update the agent")?;
    if !agent.approved {
        return Err("Approve this agent on the Agents page first".into());
    }
    if !net.allowed {
        return Err("This agent was started with --no-discovery and refuses scans".into());
    }
    match agent.state {
        AgentState::Ready => {}
        AgentState::Busy => {
            return Err(
                "The agent is running a load test. Scan after it ends so the measurements aren't disturbed"
                    .into(),
            )
        }
        _ => return Err("The agent is not connected".into()),
    }
    if st
        .scans
        .iter()
        .any(|s| s.agent_id == agent.id && s.status == ScanStatus::Running)
    {
        return Err("This agent is already scanning".into());
    }
    let computer = net.computer.clone().unwrap_or_default();
    let range = match (i.scope(), &i.cidr) {
        (Scope::Computer, _) if net.computer.is_none() => {
            return Err(
                "This agent is an older version that can't scan its own computer. Update the agent"
                    .into(),
            )
        }
        (Scope::Computer, _) if computer.is_empty() => {
            return Err("The agent runs in a container and can't reach the computer it runs on. Start it with docker compose from this version, or run sgrinder without Docker".into())
        }
        (Scope::Computer, _) => None,
        (Scope::Network, Some(c)) => Some(check_scan_range(c)?),
        (Scope::Network, None) => {
            // Networks are sorted: real ones first, container networks last.
            let n = net
                .networks
                .iter()
                .find(|n| n.private)
                .ok_or("The agent's private range is unknown. Enter the range yourself (for example 10.0.1.0/24)")?;
            Some(check_scan_range(&n.suggested)?)
        }
    };
    let outside = |a: &&String| match (a.parse(), &range) {
        (Ok(ip), Some(r)) => !r.contains(ip),
        _ => true,
    };
    let hosts =
        range.map_or(0, |r| r.host_count()) + computer.iter().filter(outside).count() as u64;
    let ports = scan::check_ports(i.ports.as_deref().unwrap_or(&scan::DEFAULT_PORTS))?;
    let rate = scan::DEFAULT_RATE;
    let attempts = hosts * ports.len() as u64;
    Ok(Plan {
        agent_id: agent.id.clone(),
        agent_name: agent.name.clone(),
        cidr: range.map(|r| r.to_string()).unwrap_or_default(),
        this_computer: !computer.is_empty(),
        hosts,
        estimated_secs: attempts.div_ceil(rate as u64),
        ports,
        rate,
        own_addrs: net.networks.iter().map(|n| n.addr.clone()).collect(),
    })
}

pub async fn start(app: &Arc<App>, i: &ScanInput) -> Result<Scan, String> {
    let p = plan(app, i).await?;
    let scan = {
        let mut st = app.discovery.lock();
        st.seq += 1;
        let scan = Scan {
            id: format!("scan-{}-{}", now_ms(), st.seq),
            agent_id: p.agent_id.clone(),
            cidr: p.cidr.clone(),
            this_computer: p.this_computer,
            ports: p.ports.clone(),
            rate: p.rate,
            hosts: p.hosts,
            status: ScanStatus::Running,
            error: None,
            started_at_unix_ms: now_ms(),
            finished_at_unix_ms: None,
            phase: "connect".into(),
            done: 0,
            total: p.hosts * p.ports.len() as u64,
            open: 0,
            services: vec![],
            presence: None,
            last_event: Some(Instant::now()),
        };
        st.scans.insert(0, scan.clone());
        st.scans.truncate(KEEP_SCANS);
        scan
    };
    let sent = app.send_to_agent(
        &p.agent_id,
        ToAgent::Discover {
            request: ScanRequest {
                scan_id: scan.id.clone(),
                cidr: p.cidr,
                ports: p.ports,
                rate: p.rate,
                this_computer: p.this_computer,
            },
        },
    );
    if !sent {
        app.discovery.agent_gone(&p.agent_id);
        return Err("Couldn't send the scan request to the agent".into());
    }
    Ok(scan)
}

/// A scan with a suggestion for every service.
fn scan_view(s: &Scan, list: &flaws::FlawList) -> Value {
    let mut v = json!(s);
    v["services"] = json!(s
        .services
        .iter()
        .map(|svc| {
            let mut x = json!(svc);
            x["recommendation"] = json!(recommend::recommend(svc));
            let reports = svc.reports(list);
            x["hints"] = json!(hints::hints(svc, &reports));
            x["flaws"] = json!(reports);
            x
        })
        .collect::<Vec<_>>());
    v
}

/// Compact result for the AI tools.
pub fn latest_for_tool(app: &App) -> Value {
    let st = app.discovery.lock();
    let Some(s) = st.scans.first() else {
        return json!({ "enabled": st.enabled, "scan": null, "note": "No scan has run yet" });
    };
    json!({
        "enabled": st.enabled,
        "scan": {
            "id": s.id, "agent_id": s.agent_id, "cidr": s.cidr, "this_computer": s.this_computer, "status": s.status, "error": s.error,
            "progress": format!("{} {}/{}", s.phase, s.done, s.total),
            "services": s.services.iter().map(|svc| {
                let r = recommend::recommend(svc);
                let reports = svc.reports(&st.flaws);
                json!({
                    "base_url": svc.base_url, "host": svc.host, "port": svc.port, "is_agent_itself": svc.is_self,
                    "status_of_root": svc.status, "title": svc.title, "server": svc.server, "error": svc.error,
                    "health": svc.health.iter().map(|h| &h.path).collect::<Vec<_>>(),
                    "openapi": svc.openapi.as_ref().map(|d| json!({
                        "source": d.source, "title": d.title, "total_endpoints": d.total_endpoints,
                        "endpoints": d.endpoints.iter().take(30).map(|e| format!("{} {}{}", e.method, e.path, if e.needs_input { " (needs input)" } else { "" })).collect::<Vec<_>>(),
                    })),
                    "runs_on_agents_computer": svc.this_computer, "reach": svc.reach,
                    "security_hints": hints::hints(svc, &reports).iter().map(|h| json!({ "level": h.level, "about": h.about(), "detail": h.detail })).collect::<Vec<_>>(),
                    "known_flaws": reports.iter().map(|r| json!({
                        "program": r.name, "version": r.version, "distribution": r.distro, "total": r.total,
                        "used_in_real_attacks": r.exploited, "worst": r.worst, "fixed_in_version": r.fixed_in,
                        "examples": r.flaws.iter().take(5).collect::<Vec<_>>(),
                    })).collect::<Vec<_>>(),
                    "kind": r.kind, "reason": r.reason, "suggested_script_path": r.script_path, "suggested_script": r.script,
                })
            }).collect::<Vec<_>>(),
            "presence": s.presence,
            "known_flaws_list_from": st.flaws.date,
        }
    })
}

// ── HTTP API ───────────────────────────────────────────────────────────

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/discovery", get(overview))
        .route("/api/discovery/settings", put(put_settings))
        .route("/api/discovery/plan", post(post_plan))
        .route("/api/discovery/neighbors", post(count_neighbors))
        .route("/api/discovery/public-address", post(public_address))
        .route("/api/discovery/flaws/update", post(update_flaws))
        .route("/api/discovery/scans", post(post_scan))
        .route("/api/discovery/scans/{id}", get(get_scan))
        .route("/api/discovery/scans/{id}/cancel", post(cancel_scan))
}

fn bad(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(json!({ "error": msg.into() }))).into_response()
}

async fn overview(State(app): State<Arc<App>>) -> Json<Value> {
    let agents = crate::server::list_agents(State(app.clone())).await.0;
    let st = app.discovery.lock();
    Json(json!({
        "enabled": st.enabled,
        "persisted": app.discovery.file.is_some(),
        "default_ports": scan::DEFAULT_PORTS,
        "rate": scan::DEFAULT_RATE,
        "flaws_date": st.flaws.date,
        "agents": agents.iter().filter(|a| a.state != AgentState::Offline).map(|a| agent_view(a, st.agents.get(&a.id))).collect::<Vec<_>>(),
        "scans": st.scans.iter().map(|s| json!({
            "id": s.id, "agent_id": s.agent_id, "cidr": s.cidr, "this_computer": s.this_computer, "status": s.status,
            "started_at_unix_ms": s.started_at_unix_ms, "finished_at_unix_ms": s.finished_at_unix_ms,
            "services": s.services.len(),
        })).collect::<Vec<_>>(),
    }))
}

#[derive(Deserialize)]
struct SettingsBody {
    enabled: bool,
}

async fn put_settings(State(app): State<Arc<App>>, Json(b): Json<SettingsBody>) -> Response {
    match app.discovery.set_enabled(b.enabled) {
        Ok(()) => Json(json!({ "enabled": b.enabled })).into_response(),
        Err(e) => bad(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[derive(Deserialize)]
struct AskBody {
    agent_id: String,
}

/// Asks one agent a question and waits for its answer. `None`: it didn't answer in time.
/// Nothing about the answer is kept.
async fn ask(
    app: &App,
    agent_id: String,
    question: impl FnOnce(String) -> ToAgent,
) -> Result<Option<AgentEvent>, String> {
    let (tx, rx) = oneshot::channel();
    let key = {
        let mut st = app.discovery.lock();
        if !st.enabled {
            return Err("Nearby server scan is off. Turn it on first under [Find nearby servers] on the Agents page".into());
        }
        match st.agents.get(&agent_id) {
            None => return Err(format!("No such agent: {agent_id}")),
            Some(n) if !n.allowed => {
                return Err("This agent was started with --no-discovery and refuses scans".into())
            }
            Some(_) => {}
        }
        st.seq += 1;
        let key = (agent_id, format!("ask-{}", st.seq));
        st.asking.insert(key.clone(), tx);
        key
    };
    let answer = if app.send_to_agent(&key.0, question(key.1.clone())) {
        let answer = tokio::time::timeout(Duration::from_secs(8), rx).await;
        answer.ok().and_then(Result::ok)
    } else {
        None
    };
    app.discovery.lock().asking.remove(&key);
    Ok(answer)
}

/// How many devices an agent's computer already knows. Sends nothing to the network, so it
/// needs no confirmation.
async fn count_neighbors(State(app): State<Arc<App>>, Json(b): Json<AskBody>) -> Response {
    let question = |request_id| ToAgent::CountNeighbors { request_id };
    match ask(&app, b.agent_id, question).await {
        Err(e) => bad(StatusCode::BAD_REQUEST, e),
        Ok(Some(AgentEvent::Neighbors { known, .. })) => Json(known).into_response(),
        Ok(_) => bad(
            StatusCode::BAD_GATEWAY,
            "The agent didn't respond. It may be disconnected, or an older version that can't count",
        ),
    }
}

/// The address an agent's network shows to the internet. The agent asks an outside service,
/// so this only runs when a person presses the button that names it. Not logged or stored.
async fn public_address(State(app): State<Arc<App>>, Json(b): Json<AskBody>) -> Response {
    let question = |request_id| ToAgent::PublicAddress { request_id };
    match ask(&app, b.agent_id, question).await {
        Err(e) => bad(StatusCode::BAD_REQUEST, e),
        Ok(Some(AgentEvent::PublicAddress {
            address: Some(a), ..
        })) => Json(json!({ "address": a })).into_response(),
        Ok(_) => bad(
            StatusCode::BAD_GATEWAY,
            "Couldn't find out the public IP. This network may block checkip.amazonaws.com, or the agent is an older version",
        ),
    }
}

/// Fetches the public list of known flaws. The request is the same for everyone and says
/// nothing about the servers found.
async fn update_flaws(State(app): State<Arc<App>>) -> Response {
    let d = &app.discovery;
    let Ok(_one_at_a_time) = d.fetching.try_lock() else {
        return bad(StatusCode::CONFLICT, "The list is already being downloaded");
    };
    match fetch_flaws().await {
        Ok(list) => {
            let mut st = d.lock();
            if list.date >= st.flaws.date {
                if let Some(f) = &d.flaws_file {
                    let saved = serde_json::to_vec(&list)
                        .map_err(|e| e.to_string())
                        .and_then(|b| std::fs::write(f, b).map_err(|e| e.to_string()));
                    if let Err(e) = saved {
                        eprintln!("couldn't save the list of known flaws: {e}");
                    }
                }
                st.flaws = Arc::new(list);
            }
            Json(json!({ "flaws_date": st.flaws.date })).into_response()
        }
        Err(e) => {
            eprintln!("list of known flaws: {e}");
            bad(
                StatusCode::BAD_GATEWAY,
                "Couldn't download the list. This computer may have no internet access",
            )
        }
    }
}

async fn fetch_flaws() -> Result<flaws::FlawList, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    let mut r = client
        .get(flaws::SOURCE)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?;
    let mut bytes = vec![];
    while let Some(chunk) = r.chunk().await.map_err(|e| e.to_string())? {
        bytes.extend_from_slice(&chunk);
        if bytes.len() > flaws::MAX_DOWNLOAD {
            return Err("the file is too large".into());
        }
    }
    tokio::task::spawn_blocking(move || flaws::FlawList::from_osv_zip(&bytes))
        .await
        .map_err(|e| e.to_string())?
}

async fn post_plan(State(app): State<Arc<App>>, Json(i): Json<ScanInput>) -> Response {
    match plan(&app, &i).await {
        Ok(p) => Json(p).into_response(),
        Err(e) => bad(StatusCode::BAD_REQUEST, e),
    }
}

#[derive(Deserialize)]
struct StartBody {
    #[serde(flatten)]
    input: ScanInputLoose,
    /// The person confirmed they may probe this range.
    #[serde(default)]
    authorized: bool,
}

#[derive(Deserialize)]
struct ScanInputLoose {
    scope: Option<Scope>,
    agent_id: Option<String>,
    cidr: Option<String>,
    ports: Option<Vec<u16>>,
}

async fn post_scan(State(app): State<Arc<App>>, Json(b): Json<StartBody>) -> Response {
    if !b.authorized {
        return bad(
            StatusCode::BAD_REQUEST,
            "You need to confirm that you may scan this range",
        );
    }
    let i = ScanInput {
        scope: b.input.scope,
        agent_id: b.input.agent_id,
        cidr: b.input.cidr,
        ports: b.input.ports,
    };
    match start(&app, &i).await {
        Ok(s) => Json(scan_view(&s, &app.discovery.lock().flaws)).into_response(),
        Err(e) => bad(StatusCode::BAD_REQUEST, e),
    }
}

async fn get_scan(State(app): State<Arc<App>>, Path(id): Path<String>) -> Response {
    let st = app.discovery.lock();
    match st.scans.iter().find(|s| s.id == id) {
        Some(s) => Json(scan_view(s, &st.flaws)).into_response(),
        None => bad(StatusCode::NOT_FOUND, "No such scan"),
    }
}

async fn cancel_scan(State(app): State<Arc<App>>, Path(id): Path<String>) -> Response {
    let agent = {
        let st = app.discovery.lock();
        match st.scans.iter().find(|s| s.id == id) {
            Some(s) if s.status == ScanStatus::Running => s.agent_id.clone(),
            Some(_) => return Json(json!({ "ok": true })).into_response(),
            None => return bad(StatusCode::NOT_FOUND, "No such scan"),
        }
    };
    if !app.send_to_agent(
        &agent,
        ToAgent::CancelDiscover {
            scan_id: id.clone(),
        },
    ) {
        // The agent is gone; the scan is over anyway.
        app.discovery.agent_gone(&agent);
    }
    Json(json!({ "ok": true })).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_network_is_only_scanned_when_asked_for() {
        let scope = |v: Value| serde_json::from_value::<ScanInput>(v).unwrap().scope();
        assert_eq!(scope(json!({})), Scope::Computer);
        assert_eq!(scope(json!({ "cidr": "10.0.1.0/24" })), Scope::Network);
        assert_eq!(scope(json!({ "scope": "network" })), Scope::Network);
    }
    use crate::server::{build, ServeConfig};
    use std::net::SocketAddr;

    /// Controller + agent in one process; the agent scans a loopback API server
    /// (loopback /32 is allowed only in unit tests).
    #[tokio::test]
    async fn agent_scans_and_controller_recommends() {
        let api = axum::Router::new()
            .route("/health", get(|| async { "ok" }))
            .route(
                "/openapi.json",
                get(|| async {
                    r#"{"openapi":"3.1.0","info":{"title":"Books"},"paths":{"/books":{"get":{}}}}"#
                }),
            );
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let api_port = l.local_addr().unwrap().port();
        tokio::spawn(async move { axum::serve(l, api).await.unwrap() });

        let (router, app) = build(&ServeConfig {
            listen: "127.0.0.1:0".parse().unwrap(),
            agent_key: Some("test-key".into()),
            ..Default::default()
        })
        .unwrap();
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        tokio::spawn(async move {
            axum::serve(
                l,
                router.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .unwrap()
        });
        tokio::spawn(crate::agent::run_agent(crate::agent::AgentConfig {
            controller: base,
            name: "a1".into(),
            region: "default".into(),
            allow_discovery: true,
            key: Some("test-key".into()),
            key_file: None,
        }));
        for _ in 0..100 {
            if app.discovery.lock().agents.contains_key("a1") {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }

        let count = |id: &str| {
            count_neighbors(
                State(app.clone()),
                Json(AskBody {
                    agent_id: id.into(),
                }),
            )
        };
        assert_eq!(count("a1").await.status(), StatusCode::BAD_REQUEST);
        let input = ScanInput {
            scope: Some(Scope::Network),
            agent_id: Some("a1".into()),
            cidr: Some("127.0.0.1/32".into()),
            ports: Some(vec![api_port]),
        };
        assert!(start(&app, &input).await.unwrap_err().contains("is off"));
        app.discovery.set_enabled(true).unwrap();
        assert_eq!(count("a1").await.status(), StatusCode::OK);
        assert_eq!(count("nobody").await.status(), StatusCode::BAD_REQUEST);
        assert!(app.discovery.lock().asking.is_empty());
        // Answers of an agent reach only the question they belong to.
        let (tx, mut rx) = oneshot::channel();
        let key = ("a1".to_string(), "ask-x".to_string());
        app.discovery.lock().asking.insert(key, tx);
        let says = |agent: &str| {
            let event = AgentEvent::PublicAddress {
                request_id: "ask-x".into(),
                address: Some("203.0.113.7".parse().unwrap()),
            };
            app.discovery.on_event(agent, event);
        };
        says("a2");
        assert!(rx.try_recv().is_err());
        says("a1");
        assert!(matches!(
            rx.try_recv(),
            Ok(AgentEvent::PublicAddress {
                address: Some(_),
                ..
            })
        ));
        let scan = start(&app, &input).await.unwrap();
        let mut done = None;
        for _ in 0..200 {
            let s = app.discovery.lock().scans[0].clone();
            if s.status != ScanStatus::Running {
                done = Some(s);
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let s = done.expect("scan finished");
        assert_eq!(s.id, scan.id);
        assert_eq!(s.status, ScanStatus::Done, "{:?}", s.error);
        assert_eq!(s.services.len(), 1);
        assert_eq!(
            s.presence.as_ref().map(|p| (p.devices.len(), p.unknown)),
            Some((0, 0))
        );
        let v = scan_view(&s, &flaws::FlawList::built_in());
        let rec = &v["services"][0]["recommendation"];
        assert_eq!(rec["kind"], "API server (OpenAPI)");
        assert_eq!(rec["endpoints"], json!(["/books", "/health"]));
        assert!(
            latest_for_tool(&app)["scan"]["services"][0]["suggested_script"]
                .as_str()
                .unwrap()
                .contains("/books")
        );
    }
}
