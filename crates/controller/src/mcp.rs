//! MCP server: lets external AI clients (Claude Code, Claude Desktop, Cursor, ...) use
//! the same tools as the built-in AI assistant, over Streamable HTTP at `POST /mcp`.
//!
//! - Off until an API token is issued in the settings screen. Clients send it as
//!   `Authorization: Bearer <token>`. Only a SHA-256 hash of the token is stored.
//! - Dual-era and stateless: modern clients (protocol 2026-07-28, per-request `_meta`,
//!   `server/discover`) and legacy clients (2025-03-26 … 2025-11-25, `initialize`
//!   handshake) are both served; no session ids are minted.
//! - Tools that send traffic to a target (`save_script`, `validate_script`,
//!   `create_test`, `discover_nearby`) never run on the client's say-so. The call
//!   puts an approval card in the sgrinder web UI and waits; a person approves or
//!   rejects it there. A call that is still waiting returns an `approval_id`, and the
//!   client asks again with `check_approval`.

use crate::assistant::tools::{self, ConfirmItem};
use crate::now_ms;
use crate::server::App;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::Engine;
use chacha20poly1305::aead::{KeyInit, OsRng};
use chacha20poly1305::ChaCha20Poly1305;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tokio::sync::Notify;

pub const MODERN_VERSIONS: [&str; 1] = ["2026-07-28"];
pub const LEGACY_VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];
/// How long one tool call waits for a person before handing back an approval id.
const APPROVAL_WAIT: Duration = Duration::from_secs(45);
/// Unanswered approvals are dropped after this long.
const APPROVAL_TTL: Duration = Duration::from_secs(15 * 60);
const MAX_RESULT_CHARS: usize = 100_000;

const ERR_PARSE: i64 = -32700;
const ERR_INVALID: i64 = -32600;
const ERR_NO_METHOD: i64 = -32601;
const ERR_PARAMS: i64 = -32602;
const ERR_HEADER_MISMATCH: i64 = -32020;
const ERR_UNSUPPORTED_VERSION: i64 = -32022;

// ── state ──────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Default, Clone)]
struct Saved {
    token_sha256: Option<String>,
    token_hint: Option<String>,
    created_at_unix_ms: Option<u64>,
}

#[derive(Clone, Debug, PartialEq)]
enum ApprovalState {
    Waiting,
    Running,
    Done(Result<Value, String>),
    Rejected,
    Expired,
}

struct Approval {
    id: String,
    tool: String,
    input: Value,
    item: ConfirmItem,
    client: String,
    created: Instant,
    created_at_unix_ms: u64,
    state: ApprovalState,
    changed: Arc<Notify>,
}

struct MState {
    saved: Saved,
    last_used_at_unix_ms: Option<u64>,
    last_client: Option<String>,
    approvals: Vec<Approval>,
    /// Legacy clients name themselves only in `initialize`; remember the name per
    /// session id so approval cards can say who is asking.
    sessions: std::collections::VecDeque<(String, String)>,
    seq: u64,
}

pub struct Mcp {
    st: Mutex<MState>,
    file: Option<PathBuf>,
}

/// What the settings screen shows. The token itself is shown once, when issued.
#[derive(Serialize)]
pub struct McpSettings {
    pub enabled: bool,
    pub token_hint: Option<String>,
    pub created_at_unix_ms: Option<u64>,
    pub last_used_at_unix_ms: Option<u64>,
    pub last_client: Option<String>,
    /// Whether the token survives a controller restart.
    pub persisted: bool,
    pub path: &'static str,
    pub protocol_versions: Vec<&'static str>,
}

fn sha256_hex(s: &str) -> String {
    Sha256::digest(s.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Equal-time comparison, so response timing does not leak how much matched.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |acc, (x, y)| acc | (x ^ y))
            == 0
}

impl Mcp {
    pub fn open(data_dir: Option<&std::path::Path>) -> Self {
        let file = data_dir.map(|d| d.join("mcp.json"));
        let saved = file
            .as_ref()
            .and_then(|f| std::fs::read(f).ok())
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Self {
            st: Mutex::new(MState {
                saved,
                last_used_at_unix_ms: None,
                last_client: None,
                approvals: vec![],
                sessions: Default::default(),
                seq: 0,
            }),
            file,
        }
    }

    fn lock(&self) -> MutexGuard<'_, MState> {
        let mut st = self.st.lock().unwrap_or_else(|p| p.into_inner());
        for a in st.approvals.iter_mut() {
            if a.state == ApprovalState::Waiting && a.created.elapsed() > APPROVAL_TTL {
                a.state = ApprovalState::Expired;
                a.changed.notify_waiters();
            }
        }
        // Keep finished ones a while so a late check_approval still finds them.
        st.approvals
            .retain(|a| a.created.elapsed() < APPROVAL_TTL * 2);
        st
    }

    pub fn settings(&self) -> McpSettings {
        let st = self.lock();
        McpSettings {
            enabled: st.saved.token_sha256.is_some(),
            token_hint: st.saved.token_hint.clone(),
            created_at_unix_ms: st.saved.created_at_unix_ms,
            last_used_at_unix_ms: st.last_used_at_unix_ms,
            last_client: st.last_client.clone(),
            persisted: self.file.is_some(),
            path: "/mcp",
            protocol_versions: MODERN_VERSIONS
                .iter()
                .chain(LEGACY_VERSIONS.iter())
                .copied()
                .collect(),
        }
    }

    fn save(&self, saved: &Saved) -> Result<(), String> {
        if let Some(f) = &self.file {
            let bytes = serde_json::to_vec_pretty(saved).unwrap_or_default();
            let tmp = f.with_extension("json.tmp");
            std::fs::write(&tmp, bytes)
                .and_then(|_| std::fs::rename(&tmp, f))
                .map_err(|e| format!("MCP 설정을 저장하지 못했습니다: {e}"))?;
        }
        Ok(())
    }

    /// Issues a new token (replacing any old one) and returns it.
    pub fn issue_token(&self) -> Result<String, String> {
        let mut bytes = ChaCha20Poly1305::generate_key(&mut OsRng).to_vec();
        bytes.truncate(32);
        let token = format!(
            "sgr_{}",
            base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(&bytes)
        );
        let saved = Saved {
            token_sha256: Some(sha256_hex(&token)),
            token_hint: Some(token[token.len() - 4..].to_string()),
            created_at_unix_ms: Some(now_ms()),
        };
        self.save(&saved)?;
        let mut st = self.lock();
        st.saved = saved;
        st.last_used_at_unix_ms = None;
        st.last_client = None;
        Ok(token)
    }

    pub fn revoke(&self) -> Result<(), String> {
        self.save(&Saved::default())?;
        let mut st = self.lock();
        st.saved = Saved::default();
        for a in st.approvals.iter_mut() {
            if a.state == ApprovalState::Waiting {
                a.state = ApprovalState::Expired;
                a.changed.notify_waiters();
            }
        }
        Ok(())
    }

    fn check_token(&self, presented: Option<&str>) -> Result<(), &'static str> {
        let st = self.lock();
        let Some(hash) = &st.saved.token_sha256 else {
            return Err("MCP 가 꺼져 있습니다. sgrinder 설정 화면에서 API 토큰을 발급하세요");
        };
        match presented {
            Some(t) if same(&sha256_hex(t.trim()), hash) => Ok(()),
            Some(_) => Err("API 토큰이 맞지 않습니다"),
            None => Err("Authorization: Bearer <API 토큰> 헤더가 필요합니다"),
        }
    }

    fn touch(&self, client: &str) {
        let mut st = self.lock();
        st.last_used_at_unix_ms = Some(now_ms());
        st.last_client = Some(client.to_string());
    }
}

// ── routes ─────────────────────────────────────────────────────────────

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/mcp", post(mcp_post).get(not_allowed).delete(end_session))
        .route("/api/mcp", get(get_settings))
        .route("/api/mcp/token", post(post_token).delete(delete_token))
        .route("/api/mcp/approvals", get(list_approvals))
        .route("/api/mcp/approvals/{id}", post(decide))
}

fn api_error(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(json!({ "error": msg.into() }))).into_response()
}

async fn get_settings(State(app): State<Arc<App>>) -> Json<McpSettings> {
    Json(app.mcp.settings())
}

async fn post_token(State(app): State<Arc<App>>) -> Response {
    match app.mcp.issue_token() {
        Ok(token) => {
            Json(json!({ "token": token, "settings": app.mcp.settings() })).into_response()
        }
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn delete_token(State(app): State<Arc<App>>) -> Response {
    match app.mcp.revoke() {
        Ok(()) => Json(app.mcp.settings()).into_response(),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[derive(Serialize)]
struct ApprovalView {
    id: String,
    client: String,
    created_at_unix_ms: u64,
    item: ConfirmItem,
}

async fn list_approvals(State(app): State<Arc<App>>) -> Json<Vec<ApprovalView>> {
    let st = app.mcp.lock();
    Json(
        st.approvals
            .iter()
            .filter(|a| a.state == ApprovalState::Waiting)
            .map(|a| ApprovalView {
                id: a.id.clone(),
                client: a.client.clone(),
                created_at_unix_ms: a.created_at_unix_ms,
                item: a.item.clone(),
            })
            .collect(),
    )
}

#[derive(Deserialize)]
struct Decision {
    approved: bool,
}

/// A person's answer from the web UI. Runs the tool right away when approved.
async fn decide(
    State(app): State<Arc<App>>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(d): Json<Decision>,
) -> Response {
    // Browsers always send Sec-Fetch-Site and scripts in a page cannot change it, so an
    // approval has to come from a page of this controller. (A program with its own HTTP
    // client could still send it; the MCP tools tell AI clients never to do that.)
    let site = headers
        .get("sec-fetch-site")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if site != "same-origin" {
        return api_error(
            StatusCode::FORBIDDEN,
            "승인은 sgrinder 웹 화면에서만 할 수 있습니다",
        );
    }
    let (tool, input, changed) = {
        let mut st = app.mcp.lock();
        let Some(a) = st.approvals.iter_mut().find(|a| a.id == id) else {
            return api_error(
                StatusCode::NOT_FOUND,
                "승인 요청이 없습니다 (만료되었을 수 있어요)",
            );
        };
        if a.state != ApprovalState::Waiting {
            return api_error(StatusCode::CONFLICT, "이미 처리된 요청입니다");
        }
        if !d.approved {
            a.state = ApprovalState::Rejected;
            a.changed.notify_waiters();
            return Json(json!({ "ok": true })).into_response();
        }
        a.state = ApprovalState::Running;
        (a.tool.clone(), a.input.clone(), a.changed.clone())
    };
    let r = tools::run(&app, &tool, &input).await;
    let reply = match &r {
        Ok(_) => json!({ "ok": true }),
        Err(e) => json!({ "ok": false, "error": e }),
    };
    {
        let mut st = app.mcp.lock();
        if let Some(a) = st.approvals.iter_mut().find(|a| a.id == id) {
            a.state = ApprovalState::Done(r);
        }
    }
    changed.notify_waiters();
    Json(reply).into_response()
}

/// Legacy clients end their session with DELETE; there is nothing to clean up but the label.
async fn end_session(State(app): State<Arc<App>>, headers: HeaderMap) -> Response {
    if let Some(sid) = header_str(&headers, "mcp-session-id") {
        app.mcp.lock().sessions.retain(|(id, _)| id != sid);
    }
    StatusCode::NO_CONTENT.into_response()
}

async fn not_allowed() -> Response {
    (
        StatusCode::METHOD_NOT_ALLOWED,
        [(header::ALLOW, "POST")],
        "MCP endpoint: send JSON-RPC with POST",
    )
        .into_response()
}

// ── JSON-RPC over Streamable HTTP ──────────────────────────────────────

fn rpc_error(
    status: StatusCode,
    id: &Value,
    code: i64,
    message: &str,
    data: Option<Value>,
) -> Response {
    let mut err = json!({ "code": code, "message": message });
    if let Some(d) = data {
        err["data"] = d;
    }
    let mut body = json!({ "jsonrpc": "2.0", "error": err });
    if !id.is_null() {
        body["id"] = id.clone();
    }
    (status, Json(body)).into_response()
}

fn header_str<'a>(h: &'a HeaderMap, name: &str) -> Option<&'a str> {
    h.get(name).and_then(|v| v.to_str().ok())
}

/// `=?base64?...?=` header values (Mcp-Name with non-ASCII names).
fn decode_sentinel(v: &str) -> Option<String> {
    match v
        .strip_prefix("=?base64?")
        .and_then(|r| r.strip_suffix("?="))
    {
        Some(b) => base64::engine::general_purpose::STANDARD
            .decode(b)
            .ok()
            .and_then(|b| String::from_utf8(b).ok()),
        None => Some(v.to_string()),
    }
}

/// DNS-rebinding guard: a browser Origin must be this controller itself.
fn origin_ok(h: &HeaderMap) -> bool {
    let Some(origin) = header_str(h, "origin") else {
        return true;
    };
    let host = header_str(h, "host").unwrap_or("");
    let o = origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))
        .unwrap_or("");
    !host.is_empty() && o.eq_ignore_ascii_case(host)
}

fn server_info() -> Value {
    json!({ "name": "sgrinder", "title": "sgrinder 부하 테스트", "version": env!("CARGO_PKG_VERSION") })
}

fn instructions() -> String {
    let guide = crate::assistant::prompt::SYSTEM
        .split("# 스크립트 (Lua 5.4)")
        .nth(1)
        .and_then(|s| s.split("\n# ").next())
        .unwrap_or("");
    format!(
        "sgrinder 는 분산 부하 테스트 도구입니다. 에이전트가 Lua 5.4 스크립트를 실행해 대상 서버에 부하를 줍니다.\n\
         - 실제 트래픽을 보내는 도구(save_script, validate_script, create_test, discover_nearby)는 sgrinder 웹 화면에서 사람이 승인해야 실행됩니다. \
         호출하면 승인 카드가 화면에 뜨고, 승인이 늦으면 approval_id 를 돌려줍니다. 사용자에게 승인해 달라고 말한 뒤 check_approval 을 부르세요. \
         승인 API 를 직접 부르거나 승인을 우회하려 하지 마세요.\n\
         - 사용자가 소유했거나 부하 테스트 허가를 받은 서버에만 부하를 주세요. 처음에는 작은 규모(vuser 10 이하, 1분 이하)로 시작하세요.\n\
         - 대상 서버를 모르면 discover_nearby 로 에이전트 주변 사설 대역의 HTTP 서버를 찾고 list_nearby_services 로 추천 스크립트를 보세요.\n\
         - 테스트 결과는 get_test(test_id, include_timeline) 로 읽고, 실행 중이면 get_live_stats 로 봅니다. 화면 링크는 컨트롤러 주소 뒤에 /tests/<id> 입니다.\n\n\
         # 스크립트 (Lua 5.4){guide}"
    )
}

fn is_read_only(name: &str) -> bool {
    matches!(
        name,
        "list_agents"
            | "list_tests"
            | "get_test"
            | "get_live_stats"
            | "list_scripts"
            | "read_script"
            | "list_nearby_services"
            | "check_approval"
    )
}

fn tool_list() -> Vec<Value> {
    let mut out: Vec<Value> = tools::definitions()
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(|t| {
            let name = t["name"].as_str().unwrap_or("").to_string();
            let mut desc = t["description"].as_str().unwrap_or("").to_string();
            if tools::needs_confirmation(&name) {
                desc.push_str(" (MCP: sgrinder 웹 화면의 승인 카드에서 사람이 승인해야 실행됩니다. 오래 기다리면 approval_id 를 돌려주니 check_approval 로 결과를 받으세요)");
            }
            json!({
                "name": name,
                "description": desc,
                "inputSchema": t["input_schema"],
                "annotations": {
                    "readOnlyHint": is_read_only(&name),
                    "destructiveHint": false,
                    "idempotentHint": is_read_only(&name) || name == "stop_test",
                    "openWorldHint": tools::needs_confirmation(&name),
                },
            })
        })
        .collect();
    out.push(json!({
        "name": "check_approval",
        "description": "승인을 기다리던 작업(save_script, validate_script, create_test, discover_nearby)의 결과를 받습니다. 아직 승인되지 않았으면 최대 45초 기다린 뒤 다시 '대기 중'을 돌려줍니다. 거부되거나 15분이 지나면 실행되지 않습니다.",
        "inputSchema": {
            "type": "object",
            "properties": { "approval_id": { "type": "string" } },
            "required": ["approval_id"]
        },
        "annotations": { "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false },
    }));
    out.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    out
}

fn text_result(v: &Value, is_error: bool) -> Value {
    let mut s = match v {
        Value::String(s) => s.clone(),
        other => serde_json::to_string_pretty(other).unwrap_or_default(),
    };
    if s.len() > MAX_RESULT_CHARS {
        let mut cut = MAX_RESULT_CHARS;
        while !s.is_char_boundary(cut) {
            cut -= 1;
        }
        s.truncate(cut);
        s.push_str("\n…(잘림)");
    }
    json!({ "content": [{ "type": "text", "text": s }], "isError": is_error })
}

/// Waits for a person's answer, up to `APPROVAL_WAIT`.
async fn await_approval(app: &App, id: &str) -> Value {
    let deadline = tokio::time::Instant::now() + APPROVAL_WAIT;
    loop {
        let (state, changed, title) = {
            let st = app.mcp.lock();
            let Some(a) = st.approvals.iter().find(|a| a.id == id) else {
                return text_result(
                    &json!("승인 요청이 없습니다 (만료되었거나 잘못된 approval_id)"),
                    true,
                );
            };
            (a.state.clone(), a.changed.clone(), a.item.title.clone())
        };
        let notified = changed.notified();
        tokio::pin!(notified);
        notified.as_mut().enable();
        match state {
            ApprovalState::Done(Ok(v)) => return text_result(&v, false),
            ApprovalState::Done(Err(e)) => return text_result(&json!(e), true),
            ApprovalState::Rejected => {
                return text_result(&json!("사용자가 sgrinder 화면에서 이 작업을 거부했습니다. 실행되지 않았습니다. 이유를 묻고, 같은 요청을 바로 다시 보내지 마세요"), true)
            }
            ApprovalState::Expired => {
                return text_result(&json!("승인 시간이 지나 취소되었습니다. 실행되지 않았습니다"), true)
            }
            ApprovalState::Waiting | ApprovalState::Running => {}
        }
        if tokio::time::timeout_at(deadline, notified).await.is_err() {
            // Re-check once more (a Running tool may finish right now), then hand back.
            let st = app.mcp.lock();
            if st
                .approvals
                .iter()
                .any(|a| a.id == id && matches!(a.state, ApprovalState::Done(_)))
            {
                continue;
            }
            let running = st
                .approvals
                .iter()
                .any(|a| a.id == id && a.state == ApprovalState::Running);
            return text_result(
                &json!({
                    "status": if running { "running" } else { "waiting_for_approval" },
                    "approval_id": id,
                    "message": if running {
                        format!("승인되어 실행 중입니다: {title}. check_approval 로 결과를 받으세요")
                    } else {
                        format!("sgrinder 웹 화면에 승인 카드가 떠 있습니다: {title}. 사용자에게 화면에서 승인해 달라고 말한 뒤 check_approval(approval_id) 을 부르세요. 15분 안에 승인하지 않으면 취소됩니다")
                    },
                }),
                false,
            );
        }
    }
}

async fn call_tool(app: &Arc<App>, name: &str, args: Value, client: &str) -> Value {
    if name == "check_approval" {
        let Some(id) = args.get("approval_id").and_then(|v| v.as_str()) else {
            return text_result(&json!("approval_id 가 필요합니다"), true);
        };
        return await_approval(app, id).await;
    }
    let known = tools::definitions()
        .as_array()
        .is_some_and(|a| a.iter().any(|t| t["name"] == name));
    if !known {
        return text_result(&json!(format!("알 수 없는 도구: {name}")), true);
    }
    if !tools::needs_confirmation(name) {
        return match tools::run(app, name, &args).await {
            Ok(v) => text_result(&v, false),
            Err(e) => text_result(&json!(e), true),
        };
    }
    let id = {
        let mut st = app.mcp.lock();
        st.seq += 1;
        format!("ap-{}-{}", now_ms(), st.seq)
    };
    let mut item = match tools::confirmation(app, &id, name, &args).await {
        Ok(i) => i,
        Err(e) => return text_result(&json!(e), true),
    };
    item.warnings.insert(
        0,
        format!("외부 AI 클라이언트({client})가 MCP 로 요청했습니다"),
    );
    app.mcp.lock().approvals.push(Approval {
        id: id.clone(),
        tool: name.to_string(),
        input: args,
        item,
        client: client.to_string(),
        created: Instant::now(),
        created_at_unix_ms: now_ms(),
        state: ApprovalState::Waiting,
        changed: Arc::new(Notify::new()),
    });
    await_approval(app, &id).await
}

async fn mcp_post(State(app): State<Arc<App>>, headers: HeaderMap, body: Bytes) -> Response {
    if !origin_ok(&headers) {
        return rpc_error(
            StatusCode::FORBIDDEN,
            &Value::Null,
            ERR_INVALID,
            "Origin not allowed",
            None,
        );
    }
    let bearer = header_str(&headers, "authorization").and_then(|v| {
        v.strip_prefix("Bearer ")
            .or_else(|| v.strip_prefix("bearer "))
    });
    if let Err(msg) = app.mcp.check_token(bearer) {
        return (
            StatusCode::UNAUTHORIZED,
            [(header::WWW_AUTHENTICATE, "Bearer realm=\"sgrinder\"")],
            Json(json!({ "jsonrpc": "2.0", "error": { "code": ERR_INVALID, "message": msg } })),
        )
            .into_response();
    }
    let msg: Value = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => {
            return rpc_error(
                StatusCode::BAD_REQUEST,
                &Value::Null,
                ERR_PARSE,
                "Parse error",
                None,
            )
        }
    };
    if !msg.is_object() || msg["jsonrpc"] != "2.0" {
        return rpc_error(
            StatusCode::BAD_REQUEST,
            &Value::Null,
            ERR_INVALID,
            "Invalid Request (one JSON-RPC 2.0 object per POST)",
            None,
        );
    }
    let Some(method) = msg["method"].as_str() else {
        // A response from the client: this server never asks the client anything.
        return StatusCode::ACCEPTED.into_response();
    };
    let id = msg.get("id").cloned().unwrap_or(Value::Null);
    if msg.get("id").is_none() {
        // Notification (notifications/initialized, cancelled, ...).
        return StatusCode::ACCEPTED.into_response();
    }
    let params = msg.get("params").cloned().unwrap_or(json!({}));
    let meta = &params["_meta"];
    let header_version = header_str(&headers, "mcp-protocol-version");
    let body_version = meta["io.modelcontextprotocol/protocolVersion"].as_str();
    let all_versions: Vec<&str> = MODERN_VERSIONS
        .iter()
        .chain(LEGACY_VERSIONS.iter())
        .copied()
        .collect();
    let unsupported = |requested: &str| {
        rpc_error(
            StatusCode::BAD_REQUEST,
            &id,
            ERR_UNSUPPORTED_VERSION,
            "Unsupported protocol version",
            Some(json!({ "supported": all_versions, "requested": requested })),
        )
    };

    let modern = body_version.is_some();
    let client: String;
    if let Some(v) = body_version {
        if !MODERN_VERSIONS.contains(&v) {
            return unsupported(v);
        }
        if header_version != Some(v) {
            return rpc_error(
                StatusCode::BAD_REQUEST,
                &id,
                ERR_HEADER_MISMATCH,
                "Header mismatch: MCP-Protocol-Version must match _meta protocolVersion",
                None,
            );
        }
        if header_str(&headers, "mcp-method") != Some(method) {
            return rpc_error(
                StatusCode::BAD_REQUEST,
                &id,
                ERR_HEADER_MISMATCH,
                "Header mismatch: Mcp-Method must match the request method",
                None,
            );
        }
        if method == "tools/call" {
            let name = params["name"].as_str().unwrap_or("");
            let h = header_str(&headers, "mcp-name").and_then(decode_sentinel);
            if h.as_deref() != Some(name) {
                return rpc_error(
                    StatusCode::BAD_REQUEST,
                    &id,
                    ERR_HEADER_MISMATCH,
                    "Header mismatch: Mcp-Name must match params.name",
                    None,
                );
            }
        }
        client = meta["io.modelcontextprotocol/clientInfo"]["name"]
            .as_str()
            .unwrap_or("MCP 클라이언트")
            .chars()
            .take(60)
            .collect();
    } else {
        if let Some(v) = header_version {
            if !LEGACY_VERSIONS.contains(&v) && !MODERN_VERSIONS.contains(&v) {
                return unsupported(v);
            }
            if MODERN_VERSIONS.contains(&v) && method != "initialize" {
                return rpc_error(
                    StatusCode::BAD_REQUEST,
                    &id,
                    ERR_HEADER_MISMATCH,
                    "Header mismatch: _meta io.modelcontextprotocol/protocolVersion is required",
                    None,
                );
            }
        }
        let from_init = params["clientInfo"]["name"].as_str().map(str::to_string);
        let from_session = header_str(&headers, "mcp-session-id").and_then(|sid| {
            app.mcp
                .lock()
                .sessions
                .iter()
                .find(|(id, _)| id == sid)
                .map(|(_, n)| n.clone())
        });
        client = from_init
            .or(from_session)
            .as_deref()
            .or_else(|| header_str(&headers, "user-agent"))
            .unwrap_or("MCP 클라이언트")
            .chars()
            .take(60)
            .collect();
    }
    app.mcp.touch(&client);

    let result = match method {
        "initialize" if !modern => {
            let requested = params["protocolVersion"].as_str().unwrap_or("");
            let version = if LEGACY_VERSIONS.contains(&requested) {
                requested
            } else {
                LEGACY_VERSIONS[0]
            };
            json!({
                "protocolVersion": version,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": server_info(),
                "instructions": instructions(),
            })
        }
        "server/discover" => json!({
            "supportedVersions": all_versions,
            "capabilities": { "tools": {} },
            "instructions": instructions(),
            "ttlMs": 3_600_000,
            "cacheScope": "private",
        }),
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tool_list(), "ttlMs": 300_000, "cacheScope": "private" }),
        "tools/call" => {
            let Some(name) = params["name"].as_str() else {
                return rpc_error(
                    StatusCode::OK,
                    &id,
                    ERR_PARAMS,
                    "params.name is required",
                    None,
                );
            };
            let args = match params.get("arguments") {
                None | Some(Value::Null) => json!({}),
                Some(a) if a.is_object() => a.clone(),
                Some(_) => {
                    return rpc_error(
                        StatusCode::OK,
                        &id,
                        ERR_PARAMS,
                        "params.arguments must be an object",
                        None,
                    )
                }
            };
            call_tool(&app, name, args, &client).await
        }
        _ => {
            let status = if modern {
                StatusCode::NOT_FOUND
            } else {
                StatusCode::OK
            };
            return rpc_error(status, &id, ERR_NO_METHOD, "Method not found", None);
        }
    };
    let mut result = result;
    result["resultType"] = json!("complete");
    if modern {
        result["_meta"] = json!({ "io.modelcontextprotocol/serverInfo": server_info() });
    }
    let body = Json(json!({ "jsonrpc": "2.0", "id": id, "result": result }));
    if method == "initialize" {
        // Only a label for approval cards; every request is still authorised by token.
        let sid = {
            let mut st = app.mcp.lock();
            st.seq += 1;
            let sid = format!("s{}-{}", now_ms(), st.seq);
            st.sessions.push_back((sid.clone(), client.clone()));
            while st.sessions.len() > 100 {
                st.sessions.pop_front();
            }
            sid
        };
        return ([("mcp-session-id", sid)], body).into_response();
    }
    body.into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_compare_by_hash() {
        let m = Mcp::open(None);
        assert!(m.check_token(Some("x")).is_err());
        let t = m.issue_token().unwrap();
        assert!(t.starts_with("sgr_") && t.len() > 40);
        assert!(m.check_token(Some(&t)).is_ok());
        assert!(m.check_token(Some("sgr_wrong")).is_err());
        assert!(m.check_token(None).is_err());
        m.revoke().unwrap();
        assert!(m.check_token(Some(&t)).is_err());
    }

    #[test]
    fn sentinel_headers_decode() {
        assert_eq!(decode_sentinel("get_test").as_deref(), Some("get_test"));
        assert_eq!(
            decode_sentinel("=?base64?SGVsbG8sIOS4lueVjA==?=").as_deref(),
            Some("Hello, 世界")
        );
    }

    #[test]
    fn tool_list_is_sorted_and_has_check_approval() {
        let l = tool_list();
        let names: Vec<&str> = l.iter().map(|t| t["name"].as_str().unwrap()).collect();
        let mut sorted = names.clone();
        sorted.sort();
        assert_eq!(names, sorted);
        assert!(names.contains(&"check_approval") && names.contains(&"create_test"));
        assert!(l.iter().all(|t| t["inputSchema"]["type"] == "object"));
    }
}
