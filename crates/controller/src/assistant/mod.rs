//! AI assistant: a Claude-powered chat that can read and drive the controller.
//!
//! The browser never sees the API key. It sends the conversation to
//! `POST /api/assistant/chat`; the controller adds the key, calls the Claude
//! Messages API (streamed), runs the tools against its own API, and streams the
//! result back as newline-delimited JSON events:
//!
//! | event | fields |
//! |---|---|
//! | `text` / `thinking` | `text`: a streamed fragment |
//! | `tool_start` | `id`, `name`, `input` |
//! | `tool_end` | `id`, `name`, `ok`, `summary` |
//! | `confirm` | `items`: actions waiting for the user's approval |
//! | `screen` | `calls` (`id`, `name`, `input`): actions for the browser to run on the open page, answered with `screen_results` |
//! | `notice` | `message` |
//! | `error` | `message` |
//! | `done` | `messages` (the whole conversation, to send back next time), `pending` |
//!
//! The conversation is kept by the browser and sent back whole each time, so the
//! controller keeps no chat state. Thinking blocks travel through unchanged.

pub mod claude;
pub mod prompt;
pub mod screen;
pub mod store;
pub mod tools;

pub use store::{PublicSettings, Store};

use crate::server::App;
use anyhow::Result;
use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::{Arc, OnceLock};
use tokio::sync::mpsc;

/// Tool-use round trips per chat request before the assistant has to hand back.
pub const MAX_STEPS: usize = 20;
/// Upper bound for one tool result sent to Claude.
const MAX_RESULT_CHARS: usize = 60_000;
/// Upper bound for the conversation the browser sends back.
pub const MAX_HISTORY_BYTES: usize = 4 << 20;

pub struct Assistant {
    store: Store,
    http: reqwest::Client,
}

impl Assistant {
    pub fn open(data_dir: Option<&Path>) -> Result<Self> {
        let store = Store::open(data_dir)?;
        if let Some(problem) = store.problem() {
            eprintln!("{problem}. Enter it again in settings");
        }
        Ok(Self {
            store,
            http: claude::client(),
        })
    }
}

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route(
            "/api/assistant/settings",
            get(get_settings).put(put_settings),
        )
        .route("/api/assistant/settings/key", delete(delete_key))
        .route("/api/assistant/chat", post(chat))
}

fn api_error(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(json!({ "error": msg.into() }))).into_response()
}

// ── settings ───────────────────────────────────────────────────────────

async fn get_settings(State(app): State<Arc<App>>) -> Json<PublicSettings> {
    Json(app.assistant.store.public())
}

#[derive(Deserialize)]
struct SettingsBody {
    /// New key. Omitted: keep the current one.
    api_key: Option<String>,
    model: Option<String>,
}

async fn put_settings(State(app): State<Arc<App>>, Json(b): Json<SettingsBody>) -> Response {
    let a = &app.assistant;
    let new_model = b.model.as_deref().map(str::trim);
    let model = new_model.map_or_else(|| a.store.model(), str::to_string);
    if !store::is_valid_model_id(&model) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "A Claude model ID starts with claude- and can contain only letters, digits, -, . and _ (for example claude-opus-5-6)",
        );
    }
    let key = b
        .api_key
        .as_deref()
        .map(str::trim)
        .filter(|k| !k.is_empty());
    let mut warning = None;
    if let Some(k) = key {
        if !k.starts_with("sk-ant-") {
            return api_error(
                StatusCode::BAD_REQUEST,
                "A Claude API key starts with sk-ant-. Create one under API Keys in Claude Console (platform.claude.com)",
            );
        }
        match claude::check_key(&a.http, k, &model).await {
            Ok(w) => warning = w,
            Err(e) => return api_error(StatusCode::BAD_REQUEST, format!("{e:#}")),
        }
    } else if new_model.is_some() && !store::is_known_model(&model) {
        // A typed-in ID: catch typos now rather than in the next chat.
        if let Some((k, _)) = a.store.credentials() {
            match claude::check_model(&a.http, &k, &model).await {
                Ok(w) => warning = w,
                Err(e) => return api_error(StatusCode::BAD_REQUEST, format!("{e:#}")),
            }
        }
    }
    if let Err(e) = a.store.update(key, new_model) {
        return api_error(StatusCode::BAD_REQUEST, format!("{e:#}"));
    }
    Json(json!({ "settings": a.store.public(), "warning": warning })).into_response()
}

async fn delete_key(State(app): State<Arc<App>>) -> Response {
    match app.assistant.store.update(Some(""), None) {
        Ok(()) => Json(app.assistant.store.public()).into_response(),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
    }
}

// ── chat ───────────────────────────────────────────────────────────────

#[derive(Deserialize)]
struct ChatBody {
    #[serde(default)]
    messages: Vec<Value>,
    input: Option<String>,
    context: Option<PageContext>,
    #[serde(default)]
    decisions: Vec<Decision>,
    #[serde(default)]
    screen_results: Vec<ScreenResult>,
}

/// What the browser did for a `screen` call.
#[derive(Deserialize)]
struct ScreenResult {
    id: String,
    ok: bool,
    content: Value,
}

impl ScreenResult {
    fn block(&self) -> Value {
        let text = |v: &Value| v.as_str().map_or_else(|| v.to_string(), str::to_string);
        result_block(
            &self.id,
            if self.ok {
                Ok(self.content.clone())
            } else {
                Err(text(&self.content))
            },
        )
    }
}

#[derive(Deserialize)]
struct Decision {
    id: String,
    approved: bool,
}

/// What the user is looking at. Shown to Claude in front of the message.
#[derive(Deserialize, Default)]
struct PageContext {
    path: String,
    /// UI language code (`en`, `ko`, …). Decides the reply language when the message itself doesn't.
    language: Option<String>,
    title: Option<String>,
    test_id: Option<String>,
    script_path: Option<String>,
    agent_id: Option<String>,
    /// Step of the guided tutorial the user is on, e.g. `5/8 start`.
    tutorial: Option<String>,
}

impl PageContext {
    fn render(&self) -> String {
        let mut s = format!(
            "<page_context>\nPage: {} ({})",
            self.title.as_deref().unwrap_or("-"),
            self.path
        );
        if let Some(l) = self.language.as_deref().and_then(language_name) {
            s += &format!("\nUI language: {l}");
        }
        if let Some(t) = &self.test_id {
            s += &format!("\nTest ID on screen: {t}");
        }
        if let Some(p) = &self.script_path {
            s += &format!("\nScript on screen: {p}");
        }
        if let Some(a) = &self.agent_id {
            s += &format!("\nAgent ID on screen: {a}");
        }
        if let Some(t) = &self.tutorial {
            s += &format!("\nTutorial step: {t}");
        }
        s + "\n</page_context>"
    }
}

/// Languages the web UI offers. Anything else is ignored rather than passed to Claude.
fn language_name(code: &str) -> Option<&'static str> {
    Some(match code {
        "en" => "English",
        "ko" => "Korean",
        "ja" => "Japanese",
        "zh-CN" => "Simplified Chinese",
        "es" => "Spanish",
        "pt-BR" => "Brazilian Portuguese",
        "fr" => "French",
        "de" => "German",
        _ => return None,
    })
}

fn tools_json() -> &'static Value {
    static T: OnceLock<Value> = OnceLock::new();
    T.get_or_init(|| {
        let mut t = tools::definitions();
        if let Value::Array(a) = &mut t {
            a.extend(screen::definitions());
        }
        t
    })
}

struct Out(mpsc::UnboundedSender<Bytes>);

impl Out {
    fn send(&self, v: Value) {
        let mut line = serde_json::to_vec(&v).unwrap_or_default();
        line.push(b'\n');
        let _ = self.0.send(Bytes::from(line));
    }
    fn closed(&self) -> bool {
        self.0.is_closed()
    }
}

async fn chat(State(app): State<Arc<App>>, Json(b): Json<ChatBody>) -> Response {
    let Some((key, model)) = app.assistant.store.credentials() else {
        return api_error(
            StatusCode::PRECONDITION_FAILED,
            "There is no Claude API key. Add one on the settings page",
        );
    };
    if let Err(msg) = check_history(&b.messages) {
        return api_error(StatusCode::BAD_REQUEST, msg);
    }
    let (tx, mut rx) = mpsc::unbounded_channel::<Bytes>();
    tokio::spawn(async move {
        let out = Out(tx);
        let mut messages = b.messages;
        let res = run_chat(
            &app,
            &key,
            &model,
            &mut messages,
            b.input,
            b.context,
            b.decisions,
            b.screen_results,
            &out,
        )
        .await;
        let pending = match res {
            Ok(p) => p,
            Err(e) => {
                out.send(json!({ "type": "error", "message": e }));
                false
            }
        };
        out.send(
            json!({ "type": "done", "messages": messages, "pending": pending, "model": model }),
        );
    });
    let stream = futures_util::stream::poll_fn(move |cx| {
        rx.poll_recv(cx)
            .map(|o| o.map(Ok::<_, std::convert::Infallible>))
    });
    Response::builder()
        .header(header::CONTENT_TYPE, "application/x-ndjson; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-cache")
        .header("x-accel-buffering", "no")
        .body(Body::from_stream(stream))
        .expect("response")
}

fn check_history(m: &[Value]) -> Result<(), String> {
    let size = serde_json::to_vec(m).map(|v| v.len()).unwrap_or(usize::MAX);
    if size > MAX_HISTORY_BYTES {
        return Err("The conversation is too long. Start a new chat".into());
    }
    for (i, msg) in m.iter().enumerate() {
        let role = msg["role"].as_str().unwrap_or("");
        if role != "user" && role != "assistant" {
            return Err(format!("messages[{i}] has an invalid role"));
        }
        if !msg["content"].is_array() && !msg["content"].is_string() {
            return Err(format!("messages[{i}] has invalid content"));
        }
    }
    if m.first().is_some_and(|f| f["role"] != "user") {
        return Err("The conversation must start with a user message".into());
    }
    Ok(())
}

/// Id, name and input of the tool calls in an assistant message.
pub fn tool_uses(msg: &Value) -> Vec<(String, String, Value)> {
    msg["content"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|b| b["type"] == "tool_use")
        .map(|b| {
            (
                b["id"].as_str().unwrap_or("").to_string(),
                b["name"].as_str().unwrap_or("").to_string(),
                b["input"].clone(),
            )
        })
        .collect()
}

/// The answer to one tool call, cut to a size Claude can read.
pub fn result_block(id: &str, r: Result<Value, String>) -> Value {
    match r {
        Ok(v) => {
            let mut s = serde_json::to_string(&v).unwrap_or_default();
            if s.len() > MAX_RESULT_CHARS {
                let mut cut = MAX_RESULT_CHARS;
                while !s.is_char_boundary(cut) {
                    cut -= 1;
                }
                s.truncate(cut);
                s.push_str("…(truncated)");
            }
            json!({ "type": "tool_result", "tool_use_id": id, "content": s })
        }
        Err(e) => {
            json!({ "type": "tool_result", "tool_use_id": id, "content": e, "is_error": true })
        }
    }
}

fn summarize(r: &Result<Value, String>) -> String {
    match r {
        Ok(_) => "done".into(),
        Err(e) => e.chars().take(200).collect(),
    }
}

/// Runs one tool and reports it to the browser.
async fn run_tool(app: &Arc<App>, out: &Out, id: &str, name: &str, input: &Value) -> Value {
    out.send(json!({ "type": "tool_start", "id": id, "name": name, "input": input }));
    let r = tools::run(app, name, input).await;
    out.send(json!({ "type": "tool_end", "id": id, "name": name, "ok": r.is_ok(), "summary": summarize(&r) }));
    result_block(id, r)
}

/// Adds a user turn. Nothing that was already sent is changed, only added to.
pub fn push_user(messages: &mut Vec<Value>, content: Vec<Value>) {
    if let Some(last) = messages.last_mut() {
        if last["role"] == "user" {
            // Two user turns in a row (e.g. after a refusal was dropped): merge them.
            let mut prev = match last["content"].take() {
                Value::Array(a) => a,
                Value::String(s) => vec![json!({ "type": "text", "text": s })],
                _ => vec![],
            };
            prev.extend(content);
            last["content"] = Value::Array(prev);
            return;
        }
    }
    messages.push(json!({ "role": "user", "content": content }));
}

/// Returns Ok(true) when it stopped to wait for the browser: the user's approval, or actions on the page.
#[allow(clippy::too_many_arguments)]
async fn run_chat(
    app: &Arc<App>,
    key: &str,
    model: &str,
    messages: &mut Vec<Value>,
    input: Option<String>,
    context: Option<PageContext>,
    decisions: Vec<Decision>,
    screen_results: Vec<ScreenResult>,
    out: &Out,
) -> Result<bool, String> {
    // 1. Answer the tool calls the last assistant turn left open.
    let mut content: Vec<Value> = vec![];
    let pending = messages
        .last()
        .filter(|m| m["role"] == "assistant")
        .map(tool_uses)
        .unwrap_or_default();
    if pending.is_empty() && !decisions.is_empty() {
        return Err("Nothing is waiting for approval".into());
    }
    for (id, name, input) in &pending {
        if screen::is_screen_tool(name) {
            content.push(match screen_results.iter().find(|r| r.id == *id) {
                Some(r) => r.block(),
                None => result_block(id, Err("This screen action did not run".into())),
            });
        } else if tools::needs_confirmation(name) {
            let r = match tools::confirmation(app, id, name, input).await {
                Err(e) => Err(e),
                Ok(_) => match decisions.iter().find(|d| d.id == *id) {
                    Some(d) if d.approved => {
                        content.push(run_tool(app, out, id, name, input).await);
                        continue;
                    }
                    Some(_) => Err("The user declined this action".to_string()),
                    None => Err(
                        "The user sent a new message without approving. This action did not run"
                            .to_string(),
                    ),
                },
            };
            out.send(json!({ "type": "tool_end", "id": id, "name": name, "ok": false, "summary": summarize(&r) }));
            content.push(result_block(id, r));
        } else {
            content.push(run_tool(app, out, id, name, input).await);
        }
    }

    // 2. The user's new message, with the page they are on.
    if let Some(text) = input
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
    {
        if let Some(c) = &context {
            content.push(json!({ "type": "text", "text": c.render() }));
        }
        content.push(json!({ "type": "text", "text": text }));
    }
    if content.is_empty() {
        return Err("There is no message to send".into());
    }
    push_user(messages, content);

    // 3. Let Claude work until it answers or needs an approval.
    for _ in 0..MAX_STEPS {
        if out.closed() {
            return Ok(false);
        }
        let mut body = json!({
            "model": model,
            "max_tokens": 64000,
            "stream": true,
            "system": [{ "type": "text", "text": prompt::SYSTEM }],
            "tools": tools_json(),
            "messages": messages,
            "cache_control": { "type": "ephemeral" },
        });
        if let (Some(b), Value::Object(o)) = (body.as_object_mut(), claude::model_options(model)) {
            b.extend(o);
        }
        let turn = claude::stream_turn(&app.assistant.http, key, &body, |d| match d {
            claude::Delta::Text(t) => out.send(json!({ "type": "text", "text": t })),
            claude::Delta::Thinking(t) => out.send(json!({ "type": "thinking", "text": t })),
        })
        .await
        .map_err(|e| format!("{e:#}"))?;

        if turn.stop_reason == "refusal" {
            // Nothing usable to keep; the user's message stays so they can rephrase.
            out.send(json!({ "type": "notice", "message": "Claude didn't answer this request. Try asking differently" }));
            return Ok(false);
        }
        if !turn.model.is_empty() && turn.model != model && !claude::is_dated(model, &turn.model) {
            out.send(json!({ "type": "notice", "message": format!("This answer came from the {} model instead", turn.model) }));
        }
        let content = claude::clean_fallback(turn.content);
        if content.is_empty() {
            return Err("The response was empty".into());
        }
        let msg = json!({ "role": "assistant", "content": content });
        let uses = tool_uses(&msg);
        messages.push(msg);

        match turn.stop_reason.as_str() {
            "tool_use" if !uses.is_empty() => {}
            "pause_turn" => continue,
            "max_tokens" => {
                out.send(json!({ "type": "notice", "message": "The answer was too long and got cut off. Send \"continue\" to go on" }));
                // Unanswered tool calls in a cut-off turn cannot run.
                if !uses.is_empty() {
                    let results = uses
                        .iter()
                        .map(|(id, _, _)| {
                            result_block(id, Err("Not run because the response was cut off".into()))
                        })
                        .collect();
                    push_user(messages, results);
                }
                return Ok(false);
            }
            _ => return Ok(false),
        }

        // Tools that work on the open page run in the browser.
        let calls: Vec<Value> = uses
            .iter()
            .filter(|(_, name, _)| screen::is_screen_tool(name))
            .map(|(id, name, input)| json!({ "id": id, "name": name, "input": input }))
            .collect();
        if !calls.is_empty() {
            out.send(json!({ "type": "screen", "calls": calls }));
        }

        // Tools that send traffic wait for the user.
        let mut items = vec![];
        for (id, name, input) in &uses {
            if tools::needs_confirmation(name) {
                if let Ok(item) = tools::confirmation(app, id, name, input).await {
                    items.push(item);
                }
            }
        }
        if !items.is_empty() {
            out.send(json!({ "type": "confirm", "items": items }));
        }
        if !items.is_empty() || !calls.is_empty() {
            // The rest of this turn's calls run when the browser comes back.
            return Ok(true);
        }
        let mut results = vec![];
        for (id, name, input) in &uses {
            if tools::needs_confirmation(name) {
                // Its input was unusable (no confirmation card could be built).
                let r = tools::confirmation(app, id, name, input)
                    .await
                    .map(|_| Value::Null);
                out.send(json!({ "type": "tool_end", "id": id, "name": name, "ok": false, "summary": summarize(&r) }));
                results.push(result_block(id, r.and(Err("Not run".into()))));
            } else {
                results.push(run_tool(app, out, id, name, input).await);
            }
        }
        push_user(messages, results);
    }
    out.send(json!({ "type": "notice", "message": "Stopped here because there were too many steps. Send \"continue\" to go on" }));
    Ok(false)
}
