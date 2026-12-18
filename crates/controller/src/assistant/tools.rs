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
            "description": "연결된 에이전트(부하를 만드는 머신) 목록과 상태를 봅니다. 상태(ready/busy/offline), 승인 여부, 리전, CPU·메모리·네트워크 사용량, 실행 중인 테스트가 나옵니다. 테스트를 만들기 전에 쓸 수 있는 에이전트 수를 확인할 때 씁니다.",
            "input_schema": {"type": "object", "properties": {}}
        },
        {
            "name": "list_tests",
            "description": "테스트 목록을 최신순으로 봅니다. 각 항목에 상태, 설정 요약, 끝난 테스트의 TPS·평균 응답 시간·p95·에러 수가 있습니다.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "이름·설명·스크립트 경로 검색어"},
                    "filter": {"type": "string", "enum": ["all", "running", "scheduled"]},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 50, "description": "기본 10"}
                }
            }
        },
        {
            "name": "get_test",
            "description": "테스트 하나의 설정, 상태, 리포트(전체·요청별 통계, 상태 코드, 에러 종류, check, 스크립트 에러, 에이전트 자원 사용 요약), 최근 로그를 봅니다. 결과를 해석할 때 씁니다. include_timeline 을 켜면 시간대별 TPS·응답 시간·vuser 를 최대 60개 지점으로 줄여서 줍니다. include_script 를 켜면 실행에 쓴 스크립트 본문도 줍니다.",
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
            "description": "실행 중인 테스트의 현재 상태와 최근 몇 초의 초당 통계(vuser, TPS, p50/p95/p99, 에러, 요청별 TPS)를 봅니다.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "test_id": {"type": "string"},
                    "last_seconds": {"type": "integer", "minimum": 1, "maximum": 120, "description": "기본 15"}
                },
                "required": ["test_id"]
            }
        },
        {
            "name": "stop_test",
            "description": "실행 중인 테스트를 멈추거나 예약된 테스트를 취소합니다. 부하를 줄이는 동작이라 확인 없이 바로 실행됩니다. 사용자가 멈춰 달라고 했을 때나 대상 서버가 위험해 보일 때 씁니다.",
            "input_schema": {
                "type": "object",
                "properties": {"test_id": {"type": "string"}},
                "required": ["test_id"]
            }
        },
        {
            "name": "list_scripts",
            "description": "스크립트 저장소의 파일과 폴더 목록(경로, 리비전, 마지막 커밋 메시지)을 봅니다.",
            "input_schema": {"type": "object", "properties": {}}
        },
        {
            "name": "read_script",
            "description": "스크립트 파일 내용을 읽습니다. revision 을 주지 않으면 최신 리비전입니다.",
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
            "description": "Lua 스크립트를 저장소에 저장합니다(새 파일 또는 새 리비전). 스크립트 안의 URL 이 테스트가 부하를 줄 대상 서버가 되므로, 실행 전에 사용자가 화면에서 대상 주소를 확인하고 승인해야 합니다. 승인을 기다리는 동안 다른 도구를 부르지 마세요.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "예: demo/checkout.lua (.lua 로 끝남)"},
                    "content": {"type": "string", "description": "Lua 스크립트 전체"},
                    "message": {"type": "string", "description": "커밋 메시지 (한국어로 짧게)"}
                },
                "required": ["path", "content", "message"]
            }
        },
        {
            "name": "validate_script",
            "description": "저장된 스크립트를 vuser 1명으로 run() 을 한 번 실행해 검증합니다. 대상 서버에 실제 요청이 가므로 사용자 승인이 필요합니다.",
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
            "description": "부하 테스트를 만들고 바로 시작합니다. 대상 서버에 실제 부하가 가므로 사용자 승인이 필요합니다. 스크립트는 먼저 저장소에 있어야 합니다. 처음 해보는 사용자에게는 작은 규모(에이전트 1대, vuser 10 이하, 1분 이하)부터 권하세요.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "description": {"type": "string"},
                    "tags": {"type": "array", "items": {"type": "string"}},
                    "script_path": {"type": "string"},
                    "script_revision": {"type": "integer", "minimum": 1, "description": "생략하면 최신"},
                    "agents": {"type": "integer", "minimum": 1, "description": "에이전트 수 (기본 1)"},
                    "vusers_per_agent": {"type": "integer", "minimum": 1},
                    "duration": {"type": "string", "description": "예: 30s, 5m. iterations 와 둘 중 하나"},
                    "iterations": {"type": "integer", "minimum": 1, "description": "vuser당 반복 횟수"},
                    "ramp_up": {"type": "string", "description": "모든 vuser 가 뜰 때까지 걸리는 시간. 예: 30s. 생략하면 한꺼번에 시작"},
                    "region": {"type": "string"}
                },
                "required": ["name", "script_path", "vusers_per_agent"]
            }
        },
        {
            "name": "list_nearby_services",
            "description": "가장 최근 주변 서버 탐색 결과를 봅니다. 에이전트 근처(같은 사설 대역)에서 HTTP 로 답한 서버마다 주소, 첫 화면 상태 코드, 제목, 헬스 체크 경로, OpenAPI 문서의 엔드포인트, 추천 이유와 추천 스크립트가 나옵니다. 탐색이 진행 중이면 진행률이 나오니 몇 초 뒤 다시 보세요. 추천 스크립트를 쓰려면 save_script 로 저장하세요.",
            "input_schema": {"type": "object", "properties": {}}
        },
        {
            "name": "discover_nearby",
            "description": "에이전트가 자기 주변 사설 대역(기본: 에이전트 네트워크의 /24)에서 웹 포트(80, 443, 3000, 5000, 8000, 8080, 8081, 8443, 9000)를 초당 50회 정도로 천천히 두드려 보고, 응답하는 서버의 /health 와 OpenAPI 문서를 읽어 부하 테스트 대상을 찾습니다. 탐색 요청이 실제로 나가므로 사용자 승인이 필요하고, 설정에서 탐색 기능을 켜 둬야 합니다. 시작한 뒤에는 list_nearby_services 로 결과를 보세요.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "agent_id": {"type": "string", "description": "생략하면 쓸 수 있는 첫 에이전트"},
                    "cidr": {"type": "string", "description": "예: 10.0.1.0/24. 사설 대역, /22 보다 좁게. 생략하면 에이전트 네트워크에서 고름"},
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
        return Err(format!("도구 입력이 올바른 JSON 이 아닙니다: {raw}"));
    }
    serde_json::from_value(input.clone()).map_err(|e| format!("도구 입력이 올바르지 않습니다: {e}"))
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
        "스크립트가 환경 변수(os.getenv)로 주소를 정할 수 있습니다. 에이전트의 환경 변수에 따라 위 목록과 다른 서버로 갈 수 있습니다".to_string()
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

fn script_options(script: &str) -> Option<TestOptions> {
    sgrinder_engine::script::read_options(script, "@script")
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
                return Err("스크립트 경로는 .lua 로 끝나야 합니다".into());
            }
            let prev = read(app, &i.path, None).await.ok();
            item.title = match &prev {
                Some(p) => format!(
                    "스크립트 수정: {} (리비전 {} → {})",
                    i.path,
                    p.revision,
                    p.revision + 1
                ),
                None => format!("새 스크립트 저장: {}", i.path),
            };
            item.details.push(("커밋 메시지".into(), i.message.clone()));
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
            if let Err(e) = sgrinder_engine::script::read_options(&i.content, "@script") {
                item.warnings
                    .push(format!("스크립트를 불러오지 못했습니다: {e:#}"));
            }
            if item.targets.is_empty() {
                item.warnings
                    .push("스크립트에서 대상 URL 을 찾지 못했습니다".into());
            }
            item.warnings.extend(dynamic_url_warning(&i.content));
            item.script = Some(i.content);
        }
        "validate_script" => {
            let i: ScriptIn = parse(input)?;
            let f = read(app, &i.path, i.revision).await?;
            item.title = format!("스크립트 검증 실행: {} (리비전 {})", f.path, f.revision);
            item.details.push((
                "규모".into(),
                "vuser 1명이 run() 을 한 번 실행합니다".into(),
            ));
            item.targets = script_targets(&f.content);
            item.warnings.extend(dynamic_url_warning(&f.content));
        }
        "create_test" => {
            let i: CreateIn = parse(input)?;
            let f = read(app, &i.script_path, i.script_revision).await?;
            let cfg = create_config(&i, script_options(&f.content).as_ref());
            let agents = list_agents(State(app.clone())).await.0;
            let usable = agents
                .iter()
                .filter(|a| a.approved && a.state == AgentState::Ready)
                .count();
            item.title = format!("부하 테스트 시작: {}", i.name);
            item.details.push((
                "스크립트".into(),
                format!("{} (리비전 {})", f.path, f.revision),
            ));
            item.details.push((
                "규모".into(),
                format!(
                    "에이전트 {}대 × vuser {} = 총 vuser {}",
                    cfg.agents,
                    cfg.vusers_per_agent,
                    cfg.agents * cfg.vusers_per_agent
                ),
            ));
            item.details.push((
                "종료 조건".into(),
                match cfg.threshold {
                    Threshold::Duration => format!("{} 동안", cfg.duration),
                    Threshold::Iterations => {
                        format!("vuser당 {}회 반복", cfg.iterations.unwrap_or(0))
                    }
                },
            ));
            item.details.push((
                "램프업".into(),
                i.ramp_up
                    .clone()
                    .filter(|_| cfg.ramp_up.enabled)
                    .unwrap_or_else(|| "없음 (한꺼번에 시작)".into()),
            ));
            item.details
                .push(("쓸 수 있는 에이전트".into(), format!("{usable}대")));
            if (usable as u64) < cfg.agents {
                item.warnings.push(format!(
                    "쓸 수 있는 에이전트가 {usable}대뿐이라 시작하자마자 실패합니다"
                ));
            }
            item.targets = script_targets(&f.content);
            item.warnings.extend(dynamic_url_warning(&f.content));
        }
        "discover_nearby" => {
            let i: crate::discovery::ScanInput = parse(input)?;
            let p = crate::discovery::plan(app, &i).await?;
            item.title = format!("주변 서버 탐색: {}", p.cidr);
            item.details.push(("에이전트".into(), p.agent_name.clone()));
            item.details.push((
                "범위".into(),
                format!(
                    "주소 {}개 × 포트 {}개 ({})",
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
                "속도".into(),
                format!(
                    "연결 시도 초당 {}회, 포트 확인 약 {}초",
                    p.rate, p.estimated_secs
                ),
            ));
            item.details.push((
                "보내는 것".into(),
                "열린 포트마다 GET 요청 15개 안팎 (/, 헬스 체크, OpenAPI 문서)".into(),
            ));
            item.targets = vec![p.cidr];
        }
        _ => return Err(format!("확인이 필요 없는 도구입니다: {name}")),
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
        "get_live_stats" => {
            let i: TestIdIn = parse(input)?;
            let n = i.last_seconds.unwrap_or(15).clamp(1, 120);
            let (t, ticks) = app
                .test_with_recent(&i.test_id, n)
                .ok_or_else(|| "테스트가 없습니다".to_string())?;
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
                json!({"ok": true, "note": "중지 요청을 보냈습니다. graceful stop 시간 안에 멈춥니다"}),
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
                }),
            )
            .await
            .0;
            Ok(json!(v))
        }
        "create_test" => {
            let i: CreateIn = parse(input)?;
            let f = read(app, &i.script_path, i.script_revision).await?;
            let config = create_config(&i, script_options(&f.content).as_ref());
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
                "scan_id": s.id, "cidr": s.cidr, "agent_id": s.agent_id, "status": s.status,
                "note": "탐색을 시작했습니다. 보통 수십 초 걸립니다. list_nearby_services 로 결과를 보세요",
            }))
        }
        _ => Err(format!("알 수 없는 도구: {name}")),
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
    json!({
        "count": s.count, "errors": s.errors,
        "error_rate_pct": if s.count > 0 { r1(s.errors as f64 * 100.0 / s.count as f64) } else { 0.0 },
        "mean_ms": r1(s.mean_ms), "min_ms": r1(s.min_ms), "p50_ms": r1(s.p50_ms), "p90_ms": r1(s.p90_ms),
        "p95_ms": r1(s.p95_ms), "p99_ms": r1(s.p99_ms), "max_ms": r1(s.max_ms), "stddev_ms": r1(s.stddev_ms),
        "peak_rps": r1(s.peak_rps), "bytes": s.bytes, "statuses": s.statuses, "error_kinds": s.error_kinds,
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
            "duration_secs": r1(r.duration_secs), "end_reason": r.end_reason, "hard_stopped": r.hard_stopped,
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
                v["timeline_note"] = json!(format!("{step}초 간격으로 줄였습니다"));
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
