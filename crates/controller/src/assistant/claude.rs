//! Minimal streaming client for the Claude Messages API (raw HTTP: Rust has no
//! official Anthropic SDK). Parses the SSE stream into complete content blocks and
//! forwards text and thinking deltas as they arrive.

use anyhow::{anyhow, bail, Result};
use futures_util::StreamExt;
use serde_json::{json, Value};

pub const API_VERSION: &str = "2026-10-21";
/// Server-side refusal fallbacks (`fallbacks: "default"`).
pub const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";

pub fn base_url() -> String {
    std::env::var("ANTHROPIC_BASE_URL")
        .ok()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "https://api.anthropic.com".into())
        .trim_end_matches('/')
        .to_string()
}

pub fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        // A streamed turn can be long, but a silent connection is not.
        .read_timeout(std::time::Duration::from_secs(300))
        .build()
        .expect("http client")
}

pub enum Delta<'a> {
    Text(&'a str),
    Thinking(&'a str),
}

pub struct Turn {
    pub content: Vec<Value>,
    pub stop_reason: String,
    pub model: String,
}

/// Korean message for an API error response.
pub fn describe_error(status: u16, body: &str) -> String {
    let msg = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v["error"]["message"].as_str().map(str::to_string))
        .unwrap_or_else(|| body.chars().take(300).collect());
    match status {
        401 => "The API key is not valid. Check it in settings".into(),
        403 => format!("This API key isn't allowed to make the request: {msg}"),
        404 => format!("Model or path not found: {msg}"),
        429 => "Rate limit exceeded. Try again in a moment".into(),
        529 | 503 => "The Claude API is overloaded. Try again in a moment".into(),
        _ => format!("Claude API error ({status}): {msg}"),
    }
}

async fn model_info(
    http: &reqwest::Client,
    key: &str,
    model: &str,
) -> reqwest::Result<reqwest::Response> {
    http.get(format!("{}/v1/models/{model}", base_url()))
        .header("x-api-key", key)
        .header("anthropic-version", API_VERSION)
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await
}

/// Checks a key by reading the model's metadata. Ok(None) when it works,
/// Ok(Some(warning)) when the key is valid but something else is off.
pub async fn check_key(http: &reqwest::Client, key: &str, model: &str) -> Result<Option<String>> {
    let res = match model_info(http, key, model).await {
        Ok(r) => r,
        Err(e) => {
            return Ok(Some(format!(
                "The key was saved, but it couldn't be verified because the Claude API can't be reached ({e})"
            )))
        }
    };
    let status = res.status().as_u16();
    let body = res.text().await.unwrap_or_default();
    match status {
        200 => Ok(None),
        401 | 403 => bail!("{}", describe_error(status, &body)),
        404 => Ok(Some(format!(
            "The key is valid, but it may not be able to use the {model} model"
        ))),
        _ => Ok(Some(describe_error(status, &body))),
    }
}

/// Checks a typed-in model ID with the stored key. Err only when the API says the
/// model does not exist; Ok(Some(warning)) when that could not be found out.
pub async fn check_model(http: &reqwest::Client, key: &str, model: &str) -> Result<Option<String>> {
    let unsure = |why: String| {
        Ok(Some(format!(
            "The model was saved, but its availability couldn't be checked: {why}"
        )))
    };
    let res = match model_info(http, key, model).await {
        Ok(r) => r,
        Err(e) => return unsure(format!("Couldn't reach the Claude API ({e})")),
    };
    let status = res.status().as_u16();
    if status == 200 {
        return Ok(None);
    }
    let body = res.text().await.unwrap_or_default();
    // A gateway without the Models API also answers 404, but not with this error type.
    let kind = serde_json::from_str::<Value>(&body)
        .ok()
        .and_then(|v| v["error"]["type"].as_str().map(str::to_string));
    if status == 404 && kind.as_deref() == Some("not_found_error") {
        bail!("Model {model} not found. Check the model ID (this API key may also not have access to it)");
    }
    unsure(describe_error(status, &body))
}

/// Request fields that not every model accepts. Unlisted models are treated like the
/// current generation, except that `fallbacks` is only sent where it is known to work.
pub fn model_options(model: &str) -> Value {
    let is = |ids: &[&str]| ids.iter().any(|id| model == *id || is_dated(id, model));
    let mut o = json!({});
    // Models before 4.6 have no adaptive thinking (and mostly no effort).
    if !is(&["claude-haiku-4-5", "claude-opus-4-5", "claude-sonnet-4-5"]) {
        o["thinking"] = json!({ "type": "adaptive", "display": "summarized" });
        o["output_config"] = json!({ "effort": "medium" });
    }
    if is(&[
        "claude-sonnet-5-6",
        "claude-sonnet-5-5",
        "claude-opus-5-6",
        "claude-opus-5-5",
        "claude-opus-5",
        "claude-fable-5-2",
        "claude-fable-5-1",
        "claude-fable-5",
    ]) {
        o["fallbacks"] = json!("default");
    }
    o
}

/// Whether `full` is `alias` plus a snapshot date, e.g. claude-haiku-4-5-20251001.
pub fn is_dated(alias: &str, full: &str) -> bool {
    full.strip_prefix(alias)
        .and_then(|r| r.strip_prefix('-'))
        .is_some_and(|d| d.len() == 8 && d.bytes().all(|b| b.is_ascii_digit()))
}

/// Sends one streamed Messages request and collects the assistant turn.
pub async fn stream_turn(
    http: &reqwest::Client,
    key: &str,
    body: &Value,
    mut on_delta: impl FnMut(Delta<'_>),
) -> Result<Turn> {
    let res = http
        .post(format!("{}/v1/messages", base_url()))
        .header("x-api-key", key)
        .header("anthropic-version", API_VERSION)
        .header("anthropic-beta", FALLBACK_BETA)
        .header("content-type", "application/json")
        .body(serde_json::to_vec(body)?)
        .send()
        .await
        .map_err(|e| anyhow!("Couldn't reach the Claude API: {e}"))?;
    let status = res.status().as_u16();
    if status != 200 {
        let text = res.text().await.unwrap_or_default();
        bail!("{}", describe_error(status, &text));
    }

    let mut acc = Accumulator::default();
    let mut buf: Vec<u8> = Vec::new();
    let mut stream = res.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| anyhow!("The response stream was interrupted: {e}"))?;
        buf.extend_from_slice(&chunk);
        while let Some(end) = find_event_end(&buf) {
            let raw: Vec<u8> = buf.drain(..end.0 + end.1).collect();
            let text = String::from_utf8_lossy(&raw[..end.0]);
            let data: String = text
                .lines()
                .filter_map(|l| l.strip_prefix("data:"))
                .map(|d| d.strip_prefix(' ').unwrap_or(d))
                .collect::<Vec<_>>()
                .join("\n");
            if data.is_empty() {
                continue;
            }
            let ev: Value = match serde_json::from_str(&data) {
                Ok(v) => v,
                Err(_) => continue,
            };
            acc.apply(&ev, &mut on_delta)?;
            if acc.finished {
                return acc.finish();
            }
        }
    }
    if acc.stop_reason.is_empty() {
        bail!("The response was cut off partway");
    }
    acc.finish()
}

/// Position and separator length of the first complete SSE event.
fn find_event_end(buf: &[u8]) -> Option<(usize, usize)> {
    let lf = buf.windows(2).position(|w| w == b"\n\n").map(|p| (p, 2));
    let crlf = buf
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .map(|p| (p, 4));
    match (lf, crlf) {
        (Some(a), Some(b)) => Some(if a.0 < b.0 { a } else { b }),
        (a, b) => a.or(b),
    }
}

#[derive(Default)]
struct Accumulator {
    blocks: Vec<Value>,
    partial_json: Vec<String>,
    stop_reason: String,
    model: String,
    finished: bool,
}

impl Accumulator {
    fn apply(&mut self, ev: &Value, on_delta: &mut impl FnMut(Delta<'_>)) -> Result<()> {
        match ev["type"].as_str().unwrap_or("") {
            "message_start" => {
                self.model = ev["message"]["model"].as_str().unwrap_or("").to_string();
            }
            "content_block_start" => {
                let i = ev["index"].as_u64().unwrap_or(0) as usize;
                while self.blocks.len() <= i {
                    self.blocks.push(Value::Null);
                    self.partial_json.push(String::new());
                }
                self.blocks[i] = ev["content_block"].clone();
            }
            "content_block_delta" => {
                let i = ev["index"].as_u64().unwrap_or(0) as usize;
                let Some(b) = self.blocks.get_mut(i) else {
                    return Ok(());
                };
                let d = &ev["delta"];
                match d["type"].as_str().unwrap_or("") {
                    "text_delta" => {
                        let t = d["text"].as_str().unwrap_or("");
                        append(b, "text", t);
                        on_delta(Delta::Text(t));
                    }
                    "thinking_delta" => {
                        let t = d["thinking"].as_str().unwrap_or("");
                        append(b, "thinking", t);
                        on_delta(Delta::Thinking(t));
                    }
                    "signature_delta" => {
                        b["signature"] = d["signature"].clone();
                    }
                    "input_json_delta" => {
                        self.partial_json[i].push_str(d["partial_json"].as_str().unwrap_or(""));
                    }
                    "citations_delta" => {
                        if let Some(arr) = b["citations"].as_array_mut() {
                            arr.push(d["citation"].clone());
                        } else {
                            b["citations"] = json!([d["citation"].clone()]);
                        }
                    }
                    _ => {}
                }
            }
            "content_block_stop" => {
                let i = ev["index"].as_u64().unwrap_or(0) as usize;
                if let Some(b) = self.blocks.get_mut(i) {
                    let p = std::mem::take(&mut self.partial_json[i]);
                    if !p.is_empty() {
                        // Inputs that do not parse are kept as a marker; the tool
                        // runner reports them back to Claude as an error.
                        b["input"] = serde_json::from_str(&p)
                            .unwrap_or_else(|_| json!({ "__invalid_json": p }));
                    }
                }
            }
            "message_delta" => {
                if let Some(r) = ev["delta"]["stop_reason"].as_str() {
                    self.stop_reason = r.to_string();
                }
            }
            "message_stop" => self.finished = true,
            "error" => {
                let msg = ev["error"]["message"].as_str().unwrap_or("unknown error");
                let kind = ev["error"]["type"].as_str().unwrap_or("");
                if kind == "overloaded_error" {
                    bail!("The Claude API is overloaded. Try again in a moment");
                }
                bail!("Claude API error: {msg}");
            }
            _ => {}
        }
        Ok(())
    }

    fn finish(self) -> Result<Turn> {
        Ok(Turn {
            content: self.blocks.into_iter().filter(|b| !b.is_null()).collect(),
            stop_reason: self.stop_reason,
            model: self.model,
        })
    }
}

fn append(b: &mut Value, field: &str, t: &str) {
    let cur = b[field].as_str().unwrap_or("").to_string();
    b[field] = Value::String(cur + t);
}

/// After a mid-output refusal fallback, blocks that came before the last `fallback`
/// block must not be echoed back except text (see the refusals-and-fallback docs).
/// Returns the content to keep in the history.
pub fn clean_fallback(content: Vec<Value>) -> Vec<Value> {
    let Some(last) = content.iter().rposition(|b| b["type"] == "fallback") else {
        return content;
    };
    content
        .into_iter()
        .enumerate()
        .filter(|(i, b)| {
            *i >= last
                || !matches!(
                    b["type"].as_str(),
                    Some("thinking" | "redacted_thinking" | "tool_use" | "server_tool_use")
                )
        })
        .map(|(_, b)| b)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accumulates_blocks() {
        let events = [
            json!({"type":"message_start","message":{"model":"claude-sonnet-5-5"}}),
            json!({"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}),
            json!({"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"음"}}),
            json!({"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig"}}),
            json!({"type":"content_block_stop","index":0}),
            json!({"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}),
            json!({"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"안녕"}}),
            json!({"type":"content_block_stop","index":1}),
            json!({"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"t1","name":"list_agents","input":{}}}),
            json!({"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\"a\":"}}),
            json!({"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"1}"}}),
            json!({"type":"content_block_stop","index":2}),
            json!({"type":"message_delta","delta":{"stop_reason":"tool_use"}}),
            json!({"type":"message_stop"}),
        ];
        let mut acc = Accumulator::default();
        let mut text = String::new();
        for e in &events {
            acc.apply(e, &mut |d| {
                if let Delta::Text(t) = d {
                    text.push_str(t)
                }
            })
            .unwrap();
        }
        let t = acc.finish().unwrap();
        assert_eq!(text, "안녕");
        assert_eq!(t.stop_reason, "tool_use");
        assert_eq!(t.content[0]["signature"], "sig");
        assert_eq!(t.content[2]["input"], json!({"a":1}));
    }

    #[test]
    fn options_follow_the_model() {
        let o = model_options("claude-opus-5-6");
        assert_eq!(o["fallbacks"], "default");
        assert_eq!(o["thinking"]["type"], "adaptive");
        // No server-side fallback for Haiku 5.5 or for models we do not know.
        for m in ["claude-haiku-5-5", "claude-opus-9"] {
            let o = model_options(m);
            assert!(o.get("fallbacks").is_none(), "{m}");
            assert_eq!(o["output_config"]["effort"], "medium", "{m}");
        }
        for m in ["claude-haiku-4-5", "claude-haiku-4-5-20251001"] {
            assert_eq!(model_options(m), json!({}), "{m}");
        }
        assert!(!is_dated("claude-opus-5", "claude-opus-5-5"));
    }

    #[test]
    fn drops_blocks_before_fallback() {
        let c = vec![
            json!({"type":"thinking","thinking":"x"}),
            json!({"type":"text","text":"부분"}),
            json!({"type":"tool_use","id":"a"}),
            json!({"type":"fallback","from":{},"to":{}}),
            json!({"type":"thinking","thinking":"y"}),
            json!({"type":"tool_use","id":"b"}),
        ];
        let out = clean_fallback(c);
        let kinds: Vec<_> = out.iter().map(|b| b["type"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["text", "fallback", "thinking", "tool_use"]);
    }
}
