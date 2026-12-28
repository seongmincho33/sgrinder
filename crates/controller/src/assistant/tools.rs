//! Tools the assistant can call. They run the controller's own API handlers, so the
//! assistant can do nothing the web UI could not.
//!
//! Tools that send traffic to a target server (`save_script` registers the target
//! URLs a test will hit, `validate_script` and `create_test` send requests) never run
//! on the model's say-so: the chat loop stops, the UI shows a confirmation card built
//! here from the actual input, and the tool runs only after the user approves it.

use crate::api::*;
use crate::server::{
    create_test, get_script, get_test, list_agents, list_scripts, list_tests, save_script,
    stop_test, validate_script, ApiErr, App, FileQuery, ListQuery, SaveBody, ValidateBody,
};
use axum::extract::{Path, Query, State};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sgrinder_engine::phases::{PhaseGroup, PHASE_NAMES};
use std::collections::BTreeSet;
use std::sync::Arc;

/// Tools that need the user's explicit approval in the UI.
pub fn needs_confirmation(name: &str) -> bool {
    matches!(
        name,
        "create_test" | "save_script" | "validate_script" | "discover_nearby"
    )
}

pub fn definitions() -> Value {
    let mut tools = json!([
        {
            "name": "list_agents",
            "description": "Lists connected agents (the machines that generate load) and their state: ready/busy/offline, approval, region, CPU, memory and network usage, and the test they are running. Use it to check how many agents are available before creating a test.",
            "input_schema": {"type": "object", "properties": {}}
        },
        {
            "name": "list_tests",
            "description": "Lists tests, newest first. Each item has the status, a summary of the settings and, for finished tests, TPS, average response time, p95 and error count.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Search text for name, description or script path"},
                    "filter": {"type": "string", "enum": ["all", "running", "scheduled"]},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 50, "description": "Default 10"}
                }
            }
        },
        {
            "name": "get_test",
            "description": "Reads one test: settings, status, report (stats overall and per request, status codes, error types, checks, script errors, agent resource usage) and recent logs. Use it to interpret results. phases in the report says where the time went: dns, tcp, tls, wait (request sent until the response headers arrived: server and network round trip) and receive. by_phase covers only the requests that had the phase, because reused connections skip dns, tcp and tls; to explain slow responses compare slowest_requests (about the slowest 1%) with all_requests, and never add up percentiles of phases. include_timeline adds TPS, response time and vusers over time, reduced to at most 60 points. include_script adds the script the run used.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "test_id": {"type": "string"},
                    "include_timeline": {"type": "boolean"},
                    "include_script": {"type": "boolean"}
                },
                "required": ["test_id"]
            }
        },
        {
            "name": "get_live_stats",
            "description": "Shows the current state of a running test and per-second stats for the last few seconds (vusers, TPS, p50/p95/p99, errors, TPS per request).",
            "input_schema": {
                "type": "object",
                "properties": {
                    "test_id": {"type": "string"},
                    "last_seconds": {"type": "integer", "minimum": 1, "maximum": 120, "description": "Default 15"}
                },
                "required": ["test_id"]
            }
        },
        {
            "name": "get_security_checks",
            "description": "Reads security checks, which are separate from load tests: open ports, encryption, web settings and old versions of a server. Without check_id it lists the latest 20, with it it returns what was found. Only a person can start a check, on the Security page.",
            "input_schema": {
                "type": "object",
                "properties": { "check_id": {"type": "string"} }
            }
        },
        {
            "name": "get_connection_checks",
            "description": "Reads connection checks: whether agents can reach a web address, step by step (name, port, encryption, answer, content), and how steady it is over several tries. Without check_id it lists the latest 20, with it it returns what each agent saw. Only a person can start a check, on the Connection page.",
            "input_schema": {
                "type": "object",
                "properties": { "check_id": {"type": "string"} }
            }
        },
        {
            "name": "stop_test",
            "description": "Stops a running test or cancels a scheduled one. It only reduces load, so it runs right away without confirmation. Use it when the user asks to stop or the target server looks at risk.",
            "input_schema": {
                "type": "object",
                "properties": {"test_id": {"type": "string"}},
                "required": ["test_id"]
            }
        },
        {
            "name": "list_scripts",
            "description": "Lists files and folders in the script repository (path, revision, last commit message).",
            "input_schema": {"type": "object", "properties": {}}
        },
        {
            "name": "read_script",
            "description": "Reads a script file. Without revision, the latest one is returned.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "revision": {"type": "integer", "minimum": 1}
                },
                "required": ["path"]
            }
        },
        {
            "name": "save_script",
            "description": "Saves a Lua script to the repository (a new file or a new revision). The URLs in the script become the servers a test will load, so the user has to check the target addresses in the UI and approve before it runs. Don't call other tools while waiting for approval.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "For example demo/checkout.lua (must end with .lua)"},
                    "content": {"type": "string", "description": "The full Lua script"},
                    "message": {"type": "string", "description": "Commit message (short, in the user's language)"}
                },
                "required": ["path", "content", "message"]
            }
        },
        {
            "name": "validate_script",
            "description": "Validates a saved script by running run() once with 1 vuser. It sends real requests to the target server, so the user has to approve it.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "revision": {"type": "integer", "minimum": 1}
                },
                "required": ["path"]
            }
        },
        {
            "name": "create_test",
            "description": "Creates a load test and starts it right away. It puts real load on the target server, so the user has to approve it. The script must already be in the repository. For first-time users, suggest starting small (1 agent, 10 vusers or fewer, 1 minute or less).",
            "input_schema": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "description": {"type": "string"},
                    "tags": {"type": "array", "items": {"type": "string"}},
                    "script_path": {"type": "string"},
                    "script_revision": {"type": "integer", "minimum": 1, "description": "Latest if omitted"},
                    "agents": {"type": "integer", "minimum": 1, "description": "Number of agents (default 1)"},
                    "vusers_per_agent": {"type": "integer", "minimum": 1},
                    "duration": {"type": "string", "description": "For example 30s, 5m. Use either this or iterations"},
                    "iterations": {"type": "integer", "minimum": 1, "description": "Iterations per vuser"},
                    "ramp_up": {"type": "string", "description": "Time until all vusers are running, for example 30s. If omitted, they all start at once"},
                    "region": {"type": "string"}
                },
                "required": ["name", "script_path", "vusers_per_agent"]
            }
        },
        {
            "name": "list_nearby_services",
            "description": "Shows the latest nearby server scan. For each server near the agent (same private range) that answered HTTP: address, home page status code, title, health check paths, endpoints from its OpenAPI document, the reason for the suggestion and a suggested script, and `security_hints`: things worth checking that were visible anyway. `presence` tells which other devices exist, also without an open port (evidence: open, refused = it refused a connection, neighbor = seen on the network but no port answered). For each, `closed` ports have nothing listening, `rejected` ports were turned down by a firewall and `silent` ports gave no answer, most likely a firewall that drops requests. `unknown` counts addresses that may be empty or blocked, `unreachable` those a router turned down. `known_flaws` compares the version a server told with public CVEs. Nothing was tried out. `reach` says who can reach it: network, local_only (only that computer), docker_host (the computer running Docker, unknown who else), docker (a container network). While a scan is running it shows progress, so check again in a few seconds. To use a suggested script, save it with save_script.",
            "input_schema": {"type": "object", "properties": {}}
        },
        {
            "name": "discover_nearby",
            "description": "An agent slowly checks common web ports and a few database ports on its own computer, or also on a private range, at about 50 per second over all addresses, and reads the home page, /health and the OpenAPI document of web servers that answer. It puts no load on anything and tries no logins, but it does send real requests, so the user has to approve it, and scanning must be turned on first. Before scanning a network, ask whether the user manages it or was allowed to check it, and never scan public Wi-Fi such as a library, café, school or hotel. After starting it, open `/agents/discover`, where the servers appear on a map, and see the results with list_nearby_services.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "scope": {"type": "string", "enum": ["computer", "network"], "description": "computer: only the computer the agent runs on, a good start for beginners. network: that computer and a private range. If omitted: network when cidr is given, else computer"},
                    "agent_id": {"type": "string", "description": "The first available agent if omitted"},
                    "cidr": {"type": "string", "description": "For example 10.0.1.0/24. A private range no larger than /22. Picked from the agent's network if omitted"},
                    "ports": {"type": "array", "items": {"type": "integer", "minimum": 1, "maximum": 65535}, "maxItems": 16}
                }
            }
        }
    ]);
    // Inputs are validated here (serde), so large inputs may stream as generated.
    for t in tools.as_array_mut().into_iter().flatten() {
        t["eager_input_streaming"] = json!(true);
    }
    tools
}

/// A pending action shown to the user. Built from the real input, never from model text.
#[derive(Serialize, Clone, Debug)]
pub struct ConfirmItem {
    pub id: String,
    pub tool: String,
    pub title: String,
    /// (label, value) rows.
    pub details: Vec<(String, String)>,
    /// Hosts the action sends traffic to, as far as they can be read from the script.
    pub targets: Vec<String>,
    /// Targets that the script did not have in its previous revision.
    pub new_targets: Vec<String>,
    /// Script body for save_script.
    pub script: Option<String>,
    pub warnings: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TestIdIn {
    test_id: String,
    #[serde(default)]
    include_timeline: bool,
    #[serde(default)]
    include_script: bool,
    #[serde(default)]
    last_seconds: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ListIn {
    query: Option<String>,
    filter: Option<String>,
    limit: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ScriptIn {
    path: String,
    revision: Option<u64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SaveIn {
    path: String,
    content: String,
    message: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateIn {
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    tags: Vec<String>,
    script_path: String,
    script_revision: Option<u64>,
    agents: Option<u64>,
    vusers_per_agent: u64,
    duration: Option<String>,
    iterations: Option<u64>,
    ramp_up: Option<String>,
    region: Option<String>,
}

fn parse<T: for<'de> Deserialize<'de>>(input: &Value) -> Result<T, String> {
    if let Some(raw) = input.get("__invalid_json") {
        return Err(format!("The tool input is not valid JSON: {raw}"));
    }
    serde_json::from_value(input.clone()).map_err(|e| format!("The tool input is not valid: {e}"))
}

fn err(e: ApiErr) -> String {
    e.1
}

/// Hosts (`scheme://host[:port]`) of the literal URLs in a script.
pub fn script_targets(script: &str) -> Vec<String> {
    let mut out = BTreeSet::new();
    for scheme in ["http://", "https://"] {
        let mut rest = script;
        while let Some(i) = rest.find(scheme) {
            let after = &rest[i + scheme.len()..];
            let host: String = after
                .chars()
                .take_while(|c| {
                    c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']' | '_')
                })
                .collect();
            if !host.is_empty() {
                out.insert(format!("{scheme}{host}"));
            }
            rest = after;
        }
    }
    out.into_iter().collect()
}

fn dynamic_url_warning(script: &str) -> Option<String> {
    script.contains("os.getenv").then(|| {
        "The script may take its address from an environment variable (os.getenv). Depending on the agent's environment, requests may go to servers not listed above".to_string()
    })
}

fn create_config(c: &CreateIn, script_options: Option<&TestOptions>) -> TestConfig {
    let vusers = c.vusers_per_agent;
    let (threshold, duration, iterations) = match (c.iterations, &c.duration) {
        (Some(n), None) => (Threshold::Iterations, "1m".to_string(), Some(n)),
        (_, Some(d)) => (Threshold::Duration, d.clone(), None),
        (None, None) => match script_options {
            Some(o) if o.iterations.is_some() => (Threshold::Iterations, "1m".into(), o.iterations),
            Some(o) if o.duration != "0s" => (Threshold::Duration, o.duration.clone(), None),
            _ => (Threshold::Duration, "1m".into(), None),
        },
    };
    // A linear ramp over T seconds maps onto the stepped ramp-up as
    // "one step per second, vusers/T per step".
    let ramp_up = match c.ramp_up.as_deref().map(sgrinder_engine::parse_duration) {
        Some(Ok(d)) if d.as_secs() > 0 && vusers > 1 => RampUp {
            enabled: true,
            initial: 0,
            step: vusers.div_ceil(d.as_secs()).max(1),
            initial_sleep: "0s".into(),
            interval: "1s".into(),
        },
        _ => RampUp {
            enabled: false,
            initial: 0,
            step: 10,
            initial_sleep: "0s".into(),
            interval: "1s".into(),
        },
    };
    TestConfig {
        agents: c.agents.unwrap_or(1),
        vusers_per_agent: vusers,
        region: c.region.clone().filter(|r| !r.is_empty()),
        script_path: c.script_path.clone(),
        script_revision: c.script_revision,
        target_hosts: vec![],
        threshold,
        duration,
        iterations,
        ramp_up,
        sampling_interval: 1,
        ignore_samples: 0,
        safe_distribution: false,
        ignore_too_many_errors: false,
        param: String::new(),
        graceful_stop: script_options
            .map(|o| o.graceful_stop.clone())
            .unwrap_or_else(|| "5s".into()),
        timeout: script_options
            .map(|o| o.timeout.clone())
            .unwrap_or_else(|| "30s".into()),
        insecure: script_options.is_some_and(|o| o.insecure),
        slo: Slo::default(),
        load_model: LoadModel::Vusers,
        rate: None,
        env: vec![],
    }
}

async fn script_options(script: &str) -> Option<TestOptions> {
    crate::server::script_options(script)
        .await
        .ok()
        .map(|o| TestOptions::from(&o))
}

async fn read(app: &Arc<App>, path: &str, revision: Option<u64>) -> Result<ScriptFile, String> {
    get_script(
        State(app.clone()),
        Query(FileQuery {
            path: path.to_string(),
            revision,
        }),
    )
    .await
    .map(|j| j.0)
    .map_err(err)
}

/// Builds the confirmation card for a tool that needs approval.
/// An Err means the input is unusable and goes straight back to Claude as an error.
pub async fn confirmation(
    app: &Arc<App>,
    id: &str,
    name: &str,
    input: &Value,
) -> Result<ConfirmItem, String> {
    let mut item = ConfirmItem {
        id: id.to_string(),
        tool: name.to_string(),
        title: String::new(),
        details: vec![],
        targets: vec![],
        new_targets: vec![],
        script: None,
        warnings: vec![],
    };
    match name {
        "save_script" => {
            let i: SaveIn = parse(input)?;
            if !i.path.ends_with(".lua") {
                return Err("The script path must end with .lua".into());
            }
            let prev = read(app, &i.path, None).await.ok();
            item.title = match &prev {
                Some(p) => format!(
                    "Edit script: {} (revision {} → {})",
                    i.path,
                    p.revision,
                    p.revision + 1
                ),
                None => format!("Save new script: {}", i.path),
            };
            item.details
                .push(("Commit message".into(), i.message.clone()));
            item.targets = script_targets(&i.content);
            let old: BTreeSet<String> = prev
                .as_ref()
                .map(|p| script_targets(&p.content).into_iter().collect())
                .unwrap_or_default();
            item.new_targets = item
                .targets
                .iter()
                .filter(|t| !old.contains(*t))
                .cloned()
                .collect();
            if let Err(e) = crate::server::script_options(&i.content).await {
                item.warnings
                    .push(format!("Couldn't load the script: {e:#}"));
            }
            if item.targets.is_empty() {
                item.warnings
                    .push("No target URL was found in the script".into());
            }
            item.warnings.extend(dynamic_url_warning(&i.content));
            item.script = Some(i.content);
        }
        "validate_script" => {
            let i: ScriptIn = parse(input)?;
            let f = read(app, &i.path, i.revision).await?;
            item.title = format!("Validate script: {} (revision {})", f.path, f.revision);
            item.details
                .push(("Load".into(), "1 vuser runs run() once".into()));
            item.targets = script_targets(&f.content);
            item.warnings.extend(dynamic_url_warning(&f.content));
        }
        "create_test" => {
            let i: CreateIn = parse(input)?;
            let f = read(app, &i.script_path, i.script_revision).await?;
            let cfg = create_config(&i, script_options(&f.content).await.as_ref());
            let agents = list_agents(State(app.clone())).await.0;
            let usable = agents
                .iter()
                .filter(|a| a.approved && a.state == AgentState::Ready)
                .count();
            item.title = format!("Start load test: {}", i.name);
            item.details.push((
                "Script".into(),
                format!("{} (revision {})", f.path, f.revision),
            ));
            item.details.push((
                "Load".into(),
                format!(
                    "{} agent(s) × {} vusers = {} vusers in total",
                    cfg.agents,
                    cfg.vusers_per_agent,
                    cfg.agents * cfg.vusers_per_agent
                ),
            ));
            item.details.push((
                "Stop condition".into(),
                match cfg.threshold {
                    Threshold::Duration => format!("After {}", cfg.duration),
                    Threshold::Iterations => {
                        format!("{} iterations per vuser", cfg.iterations.unwrap_or(0))
                    }
                },
            ));
            item.details.push((
                "Ramp-up".into(),
                i.ramp_up
                    .clone()
                    .filter(|_| cfg.ramp_up.enabled)
                    .unwrap_or_else(|| "None (all at once)".into()),
            ));
            item.details
                .push(("Agents available".into(), usable.to_string()));
            if (usable as u64) < cfg.agents {
                item.warnings.push(format!(
                    "Only {usable} agent(s) available, so the test will fail as soon as it starts"
                ));
            }
            item.targets = script_targets(&f.content);
            item.warnings.extend(dynamic_url_warning(&f.content));
        }
        "discover_nearby" => {
            let i: crate::discovery::ScanInput = parse(input)?;
            let p = crate::discovery::plan(app, &i).await?;
            let range = match (p.this_computer, p.cidr.as_str()) {
                (true, "") => "the agent's computer".to_string(),
                (true, cidr) => format!("the agent's computer + {cidr}"),
                (false, cidr) => cidr.to_string(),
            };
            item.title = format!("Nearby server scan: {range}");
            item.details.push(("Agent".into(), p.agent_name.clone()));
            item.details.push((
                "Range".into(),
                format!(
                    "{} addresses × {} ports ({})",
                    p.hosts,
                    p.ports.len(),
                    p.ports
                        .iter()
                        .map(|x| x.to_string())
                        .collect::<Vec<_>>()
                        .join(", ")
                ),
            ));
            item.details.push((
                "Speed".into(),
                format!(
                    "{} connection attempts per second, port check takes about {} s",
                    p.rate, p.estimated_secs
                ),
            ));
            item.details.push((
                "What is sent".into(),
                "Up to 17 small GET requests per open web port, at most 10 per second to one computer. Database ports are only checked for being open".into(),
            ));
            item.targets = vec![range];
            if !p.cidr.is_empty() {
                item.warnings.push("This also looks at other people's devices if the network isn't yours. Approve it only for a network you manage or were allowed to check, never for public Wi-Fi such as a library, café or school".into());
            }
        }
        _ => return Err(format!("This tool needs no confirmation: {name}")),
    }
    Ok(item)
}

/// Runs a tool. Confirmation, if needed, has already been given.
pub async fn run(app: &Arc<App>, name: &str, input: &Value) -> Result<Value, String> {
    match name {
        "list_agents" => {
            let agents = list_agents(State(app.clone())).await.0;
            Ok(json!(agents
                .iter()
                .map(|a| json!({
                    "id": a.id, "name": a.name, "host": a.host, "region": a.region,
                    "state": a.state, "approved": a.approved,
                    "cpu_pct": (a.cpu_pct * 10.0).round() / 10.0,
                    "mem_used_pct": if a.mem_total_bytes > 0 { (a.mem_used_bytes as f64 * 1000.0 / a.mem_total_bytes as f64).round() / 10.0 } else { 0.0 },
                    "rx_mbps": (a.rx_bps * 8.0 / 1e5).round() / 10.0,
                    "tx_mbps": (a.tx_bps * 8.0 / 1e5).round() / 10.0,
                    "test_id": a.test_id,
                }))
                .collect::<Vec<_>>()))
        }
        "list_tests" => {
            let i: ListIn = parse(input)?;
            let page = list_tests(
                State(app.clone()),
                Query(ListQuery {
                    q: i.query,
                    tag: None,
                    filter: i.filter.filter(|f| f != "all"),
                    script: None,
                    page: Some(0),
                    size: Some(i.limit.unwrap_or(10).clamp(1, 50)),
                }),
            )
            .await
            .0;
            Ok(json!({
                "total": page.total,
                "items": page.items.iter().map(|t| json!({
                    "id": t.id, "name": t.name, "status": t.status, "script_path": t.script_path,
                    "created_at_unix_ms": t.created_at_unix_ms,
                    "agents": t.config.agents, "vusers_per_agent": t.config.vusers_per_agent,
                    "duration": t.config.duration, "summary": t.summary,
                })).collect::<Vec<_>>(),
            }))
        }
        "get_test" => {
            let i: TestIdIn = parse(input)?;
            let t = get_test(State(app.clone()), Path(i.test_id))
                .await
                .map_err(err)?
                .0;
            Ok(test_view(&t, i.include_timeline, i.include_script))
        }
        "get_security_checks" => {
            #[derive(Deserialize)]
            struct In {
                check_id: Option<String>,
            }
            let i: In = parse(input)?;
            crate::security::for_tool(app, i.check_id.as_deref())
        }
        "get_connection_checks" => {
            #[derive(Deserialize)]
            struct In {
                check_id: Option<String>,
            }
            let i: In = parse(input)?;
            crate::connection::for_tool(app, i.check_id.as_deref())
        }
        "get_live_stats" => {
            let i: TestIdIn = parse(input)?;
            let n = i.last_seconds.unwrap_or(15).clamp(1, 120);
            let (t, ticks) = app
                .test_with_recent(&i.test_id, n)
                .ok_or_else(|| "Test not found".to_string())?;
            Ok(json!({
                "id": t.id, "name": t.name, "status": t.status, "error": t.error,
                "started_at_unix_ms": t.started_at_unix_ms,
                "config": {"agents": t.config.agents, "vusers_per_agent": t.config.vusers_per_agent, "duration": t.config.duration, "iterations": t.config.iterations},
                "recent_ticks": ticks.iter().map(tick_view).collect::<Vec<_>>(),
                "recent_logs": t.logs.iter().rev().take(10).rev().map(|l| format!("[{:?}] {}: {}", l.level, l.source, l.message)).collect::<Vec<_>>(),
                "finished": t.report.is_some(),
            }))
        }
        "stop_test" => {
            let i: TestIdIn = parse(input)?;
            stop_test(State(app.clone()), Path(i.test_id))
                .await
                .map_err(err)?;
            Ok(
                json!({"ok": true, "note": "Stop requested. It stops within the graceful stop time"}),
            )
        }
        "list_scripts" => Ok(json!(list_scripts(State(app.clone())).await.0)),
        "read_script" => {
            let i: ScriptIn = parse(input)?;
            Ok(json!(read(app, &i.path, i.revision).await?))
        }
        "save_script" => {
            let i: SaveIn = parse(input)?;
            let r = save_script(
                State(app.clone()),
                Json(SaveBody {
                    path: i.path.clone(),
                    content: i.content,
                    message: i.message,
                }),
            )
            .await
            .map_err(err)?
            .0;
            Ok(json!({"path": i.path, "revision": r["revision"]}))
        }
        "validate_script" => {
            let i: ScriptIn = parse(input)?;
            let f = read(app, &i.path, i.revision).await?;
            let v = validate_script(
                State(app.clone()),
                Json(ValidateBody {
                    content: f.content,
                    target_hosts: vec![],
                    path: Some(f.path.clone()),
                    env: vec![],
                    param: String::new(),
                }),
            )
            .await
            .0;
            Ok(json!(v))
        }
        "create_test" => {
            let i: CreateIn = parse(input)?;
            let f = read(app, &i.script_path, i.script_revision).await?;
            let config = create_config(&i, script_options(&f.content).await.as_ref());
            let run = create_test(
                State(app.clone()),
                Json(CreateTestRequest {
                    name: i.name,
                    description: i.description,
                    tags: i.tags,
                    config,
                    scheduled_at_unix_ms: None,
                    start: true,
                }),
            )
            .await
            .map_err(err)?
            .0;
            Ok(json!({
                "id": run.id, "status": run.status, "options": run.options,
                "link": format!("/tests/{}", run.id),
            }))
        }
        "list_nearby_services" => Ok(crate::discovery::latest_for_tool(app)),
        "discover_nearby" => {
            let i: crate::discovery::ScanInput = parse(input)?;
            let s = crate::discovery::start(app, &i).await?;
            Ok(json!({
                "scan_id": s.id, "cidr": s.cidr, "this_computer": s.this_computer, "link": "/agents/discover", "agent_id": s.agent_id, "status": s.status,
                "note": "The scan has started and usually takes tens of seconds. See the results with list_nearby_services",
            }))
        }
        _ => Err(format!("Unknown tool: {name}")),
    }
}

fn r1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn tick_view(t: &Tick) -> Value {
    json!({
        "t": r1(t.elapsed_secs), "vusers": t.active_vusers, "rps": r1(t.rps),
        "mean_ms": r1(t.mean_ms), "p50_ms": r1(t.p50_ms), "p95_ms": r1(t.p95_ms), "p99_ms": r1(t.p99_ms),
        "requests": t.requests, "errors": t.errors, "failed_checks": t.failed_checks,
        "new_script_errors": t.new_script_errors,
        "per_request_rps": t.per_request.iter().map(|(k, v)| (k.clone(), json!({"requests": v.requests, "errors": v.errors, "mean_ms": r1(v.mean_ms)}))).collect::<serde_json::Map<_, _>>(),
    })
}

fn latency_view(s: &LatencySummary) -> Value {
    let mut v = json!({
        "count": s.count, "errors": s.errors,
        "error_rate_pct": if s.count > 0 { r1(s.errors as f64 * 100.0 / s.count as f64) } else { 0.0 },
        "mean_ms": r1(s.mean_ms), "min_ms": r1(s.min_ms), "p50_ms": r1(s.p50_ms), "p90_ms": r1(s.p90_ms),
        "p95_ms": r1(s.p95_ms), "p99_ms": r1(s.p99_ms), "max_ms": r1(s.max_ms), "stddev_ms": r1(s.stddev_ms),
        "peak_rps": r1(s.peak_rps), "bytes": s.bytes, "statuses": s.statuses, "error_kinds": s.error_kinds,
    });
    if let Some(p) = &s.phases {
        v["phases"] = phases_view(p);
    }
    v
}

/// Where the time went. Phases that no request had are left out.
pub fn phases_view(p: &PhaseReport) -> Value {
    let r2 = |v: f64| (v * 100.0).round() / 100.0;
    let group = |g: &PhaseGroup| {
        let mean = PHASE_NAMES
            .iter()
            .zip(g.phase_ms)
            .filter(|(_, ms)| *ms > 0.0);
        json!({
            "requests": g.requests, "from_ms": r2(g.from_ms), "mean_ms": r2(g.mean_ms),
            "mean_ms_by_phase": mean.map(|(n, ms)| (n.to_string(), json!(r2(ms)))).collect::<serde_json::Map<_, _>>(),
        })
    };
    json!({
        "requests_that_opened_a_connection": p.connects,
        "by_phase": p.phases.iter().filter(|x| x.count > 0).map(|x| (x.phase.clone(), json!({
            "requests": x.count, "mean_ms": r2(x.mean_ms), "p50_ms": r2(x.p50_ms), "p99_ms": r2(x.p99_ms), "max_ms": r2(x.max_ms),
        }))).collect::<serde_json::Map<_, _>>(),
        "all_requests": group(&p.all), "slowest_requests": group(&p.slowest),
    })
}

fn test_view(t: &TestRun, timeline: bool, script: bool) -> Value {
    let mut v = json!({
        "id": t.id, "name": t.name, "description": t.description, "tags": t.tags,
        "status": t.status, "error": t.error, "comment": t.comment,
        "created_at_unix_ms": t.created_at_unix_ms, "started_at_unix_ms": t.started_at_unix_ms,
        "config": t.config, "effective_options": t.options, "script_revision": t.script_revision,
        "targets_in_script": script_targets(&t.script),
        "recent_logs": t.logs.iter().rev().take(20).rev().map(|l| format!("[{:?}] {}: {}", l.level, l.source, l.message)).collect::<Vec<_>>(),
    });
    if let Some(r) = &t.report {
        let monitors: Vec<Value> = r
            .monitors
            .iter()
            .map(|m| {
                let n = m.samples.len().max(1) as f64;
                let cpu_max = m.samples.iter().map(|s| s.cpu_pct).fold(0.0, f64::max);
                let cpu_avg = m.samples.iter().map(|s| s.cpu_pct).sum::<f64>() / n;
                let mem_max = m
                    .samples
                    .iter()
                    .map(|s| if s.mem_total_bytes > 0.0 { s.mem_used_bytes * 100.0 / s.mem_total_bytes } else { 0.0 })
                    .fold(0.0, f64::max);
                let tx_max = m.samples.iter().map(|s| s.tx_bps).fold(0.0, f64::max);
                let rx_max = m.samples.iter().map(|s| s.rx_bps).fold(0.0, f64::max);
                json!({
                    "kind": m.kind, "name": m.name, "cpu_avg_pct": r1(cpu_avg), "cpu_max_pct": r1(cpu_max),
                    "mem_max_pct": r1(mem_max), "rx_max_mbps": r1(rx_max * 8.0 / 1e6), "tx_max_mbps": r1(tx_max * 8.0 / 1e6),
                })
            })
            .collect();
        v["report"] = json!({
            "duration_secs": r1(r.duration_secs), "end_reason": r.end_reason, "lost_agents": r.lost_agents, "hard_stopped": r.hard_stopped,
            "iterations": r.iterations, "rps": r1(r.rps),
            "total": latency_view(&r.total),
            "requests": r.requests.iter().map(|(k, s)| (k.clone(), latency_view(s))).collect::<serde_json::Map<_, _>>(),
            "checks": r.checks, "script_errors": r.script_errors,
            "resource_usage": monitors,
        });
        if timeline {
            let step = r.timeline.len().div_ceil(60).max(1);
            v["timeline"] = json!(r
                .timeline
                .iter()
                .step_by(step)
                .map(|t| json!({
                    "t": r1(t.elapsed_secs), "vusers": t.active_vusers, "rps": r1(t.rps),
                    "mean_ms": r1(t.mean_ms), "p95_ms": r1(t.p95_ms), "p99_ms": r1(t.p99_ms), "errors": t.errors,
                }))
                .collect::<Vec<_>>());
            if step > 1 {
                v["timeline_note"] = json!(format!("Reduced to {step}-second intervals"));
            }
        }
    }
    if script {
        v["script"] = json!(t.script);
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_targets() {
        let s = r#"local BASE = os.getenv("BASE_URL") or "http://127.0.0.1:8080"
            http.get("https://api.example.com/v1/x?y=1")
            http.get(BASE .. "/a")
            http.post('http://127.0.0.1:8080/orders', b)"#;
        assert_eq!(
            script_targets(s),
            ["http://127.0.0.1:8080", "https://api.example.com"]
        );
    }
}
