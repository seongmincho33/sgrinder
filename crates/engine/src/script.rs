//! Lua scripting runtime. Every vuser gets its own Lua VM, so vusers never share
//! mutable script state and one vuser's error cannot corrupt another.
//!
//! Script API:
//! ```lua
//! options = { vusers = 50, duration = "30s", ramp_up = "5s" }
//!
//! function init(vu)            -- optional, once per vuser
//! end
//!
//! function run(vu)             -- required, called in a loop
//!   local res = http.get("http://localhost:8080/", { name = "home" })
//!   check(res.status == 200, "home is 200")
//!   sleep(0.1)
//! end
//! ```

use crate::options::{parse_duration, Options};
use crate::stats::{Recorder, Sample};
use anyhow::{anyhow, Context, Result};
use mlua::{HookTriggers, Lua, LuaSerdeExt, MultiValue, Table, Value, VmState};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// State shared by every vuser in one process.
pub struct Shared {
    pub recorder: Arc<Recorder>,
    pub client: reqwest::Client,
    pub default_timeout: Duration,
    /// Set when the graceful-stop window is over; running Lua code is interrupted.
    pub hard_stop: AtomicBool,
}

impl Shared {
    pub fn new(recorder: Arc<Recorder>, opts: &Options) -> Result<Self> {
        let client = reqwest::Client::builder()
            .tcp_nodelay(true)
            .pool_max_idle_per_host(opts.vusers.min(100_000) as usize)
            .pool_idle_timeout(Duration::from_secs(90))
            .connect_timeout(opts.timeout.min(Duration::from_secs(10)))
            .tls_danger_accept_invalid_certs(opts.insecure)
            .user_agent(concat!("sgrinder/", env!("CARGO_PKG_VERSION")))
            .build()
            .context("failed to build HTTP client")?;
        Ok(Self {
            recorder,
            client,
            default_timeout: opts.timeout,
            hard_stop: AtomicBool::new(false),
        })
    }
}

/// Reads the `options` table from a script without running any vuser code.
pub fn read_options(source: &str, chunk_name: &str) -> Result<Options> {
    let lua = Lua::new();
    install_stub_api(&lua)?;
    lua.load(source)
        .set_name(chunk_name)
        .exec()
        .map_err(|e| anyhow!("script failed to load:\n{e}"))?;
    let globals = lua.globals();
    if !matches!(globals.get::<Value>("run")?, Value::Function(_)) {
        return Err(anyhow!("script must define a function named `run(vu)`"));
    }
    let mut o = Options::default();
    let t: Option<Table> = globals
        .get("options")
        .map_err(|e| anyhow!("`options` must be a table: {e}"))?;
    let Some(t) = t else { return Ok(o) };
    for pair in t.pairs::<String, Value>() {
        let (k, v) = pair?;
        let as_dur = |v: &Value| -> Result<Duration> {
            match v {
                Value::Integer(i) => parse_duration(&i.to_string()),
                Value::Number(n) => parse_duration(&n.to_string()),
                Value::String(s) => parse_duration(&s.to_str()?),
                _ => Err(anyhow!("options.{k} must be a duration like \"30s\"")),
            }
        };
        let as_u64 = |v: &Value| -> Result<u64> {
            match v {
                Value::Integer(i) if *i >= 0 => Ok(*i as u64),
                Value::Number(n) if *n >= 0.0 && n.fract() == 0.0 => Ok(*n as u64),
                _ => Err(anyhow!("options.{k} must be a non-negative integer")),
            }
        };
        match k.as_str() {
            "vusers" => o.vusers = as_u64(&v)?,
            "duration" => o.duration = as_dur(&v)?,
            "ramp_up" => o.ramp_up = as_dur(&v)?,
            "iterations" => o.iterations = Some(as_u64(&v)?),
            "graceful_stop" => o.graceful_stop = as_dur(&v)?,
            "timeout" => o.timeout = as_dur(&v)?,
            "insecure" => o.insecure = matches!(v, Value::Boolean(true)),
            other => return Err(anyhow!("unknown option `{other}` in options table")),
        }
    }
    Ok(o)
}

/// Defines the API with no-op functions so top-level code that calls it can be loaded
/// while reading options.
fn install_stub_api(lua: &Lua) -> mlua::Result<()> {
    let g = lua.globals();
    let noop = lua.create_function(|_, _: MultiValue| Ok(()))?;
    let http = lua.create_table()?;
    for m in ["get", "post", "put", "patch", "delete", "head", "request"] {
        http.set(m, noop.clone())?;
    }
    g.set("http", http)?;
    g.set("check", noop.clone())?;
    g.set("sleep", noop)?;
    install_json(lua)?;
    Ok(())
}

/// `json` and `url` helpers, shared by the real API and the stub used to read options.
///
/// JSON `null` decodes to `nil`, so `if data.field then` behaves as expected. Use
/// `json.null` to send an explicit `null`, and `json.array(t)` to send an empty table
/// as `[]` instead of `{}`. Decoded arrays keep their array-ness when re-encoded.
fn install_json(lua: &Lua) -> mlua::Result<()> {
    let json = lua.create_table()?;
    json.set(
        "encode",
        lua.create_function(|lua, v: Value| {
            let j: serde_json::Value = lua.from_value(v)?;
            Ok(j.to_string())
        })?,
    )?;
    json.set(
        "decode",
        lua.create_function(|lua, s: mlua::LuaString| {
            let j: serde_json::Value = serde_json::from_slice(&s.as_bytes())
                .map_err(|e| mlua::Error::runtime(format!("json.decode: {e}")))?;
            let o = mlua::serde::SerializeOptions::new()
                .serialize_none_to_null(false)
                .serialize_unit_to_null(false);
            lua.to_value_with(&j, o)
        })?,
    )?;
    json.set(
        "array",
        lua.create_function(|lua, t: Option<Table>| {
            let t = match t {
                Some(t) => t,
                None => lua.create_table()?,
            };
            t.set_metatable(Some(lua.array_metatable()))?;
            Ok(t)
        })?,
    )?;
    json.set("null", lua.null())?;
    lua.globals().set("json", json)?;

    let url = lua.create_table()?;
    url.set(
        "encode",
        lua.create_function(|_, s: mlua::LuaString| Ok(percent_encode(&s.as_bytes())))?,
    )?;
    lua.globals().set("url", url)
}

/// Percent-encodes everything except RFC 3986 unreserved characters, byte by byte
/// (so UTF-8 text such as Korean is encoded correctly).
fn percent_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 3);
    for &b in bytes {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// A ready-to-run vuser VM.
pub struct Vm {
    pub lua: Lua,
    pub vu: Table,
    pub init: Option<mlua::Function>,
    pub run: mlua::Function,
}

pub fn new_vm(source: &str, chunk_name: &str, shared: Arc<Shared>, vu_id: u64) -> Result<Vm> {
    let lua = Lua::new();
    install_api(&lua, shared.clone(), vu_id)?;

    // Lets a hard stop interrupt scripts stuck in a tight loop.
    let sh = shared.clone();
    lua.set_global_hook(
        HookTriggers::new().every_nth_instruction(100_000),
        move |_, _| {
            if sh.hard_stop.load(Ordering::Relaxed) {
                Err(mlua::Error::runtime("test stopped"))
            } else {
                Ok(VmState::Continue)
            }
        },
    )?;

    lua.load(source)
        .set_name(chunk_name)
        .exec()
        .map_err(|e| anyhow!("script failed to load:\n{e}"))?;
    let g = lua.globals();
    let run: mlua::Function = g
        .get("run")
        .map_err(|_| anyhow!("script must define `run(vu)`"))?;
    let init: Option<mlua::Function> = g.get("init")?;
    let vu = lua.create_table()?;
    vu.set("id", vu_id)?;
    vu.set("iteration", 0)?;
    Ok(Vm { lua, vu, init, run })
}

fn install_api(lua: &Lua, shared: Arc<Shared>, vu_id: u64) -> mlua::Result<()> {
    let g = lua.globals();
    let http = lua.create_table()?;

    // http.request{ method=, url=, body=, headers=, name=, timeout=, discard_body= }
    let sh = shared.clone();
    let request = lua.create_async_function(move |lua, t: Table| {
        let sh = sh.clone();
        async move {
            let method: String = t
                .get::<Option<String>>("method")?
                .unwrap_or_else(|| "GET".into());
            let url: String = t
                .get::<Option<String>>("url")?
                .ok_or_else(|| mlua::Error::runtime("http.request: `url` is required"))?;
            let body: Option<mlua::LuaString> = t.get("body")?;
            let opts: Table = t.clone();
            do_request(&lua, &sh, vu_id, &method, &url, body, Some(opts)).await
        }
    })?;
    http.set("request", request)?;

    for (fname, method, has_body) in [
        ("get", "GET", false),
        ("head", "HEAD", false),
        ("delete", "DELETE", false),
        ("post", "POST", true),
        ("put", "PUT", true),
        ("patch", "PATCH", true),
    ] {
        let sh = shared.clone();
        let f = if has_body {
            lua.create_async_function(
                move |lua, (url, body, opts): (String, Option<mlua::LuaString>, Option<Table>)| {
                    let sh = sh.clone();
                    async move { do_request(&lua, &sh, vu_id, method, &url, body, opts).await }
                },
            )?
        } else {
            lua.create_async_function(move |lua, (url, opts): (String, Option<Table>)| {
                let sh = sh.clone();
                async move { do_request(&lua, &sh, vu_id, method, &url, None, opts).await }
            })?
        };
        http.set(fname, f)?;
    }
    g.set("http", http)?;

    // check(condition, name) -> condition as boolean
    let sh = shared.clone();
    g.set(
        "check",
        lua.create_function(move |_, (cond, name): (Value, Option<String>)| {
            let pass = !matches!(cond, Value::Nil | Value::Boolean(false));
            let name = name.unwrap_or_else(|| "check".into());
            sh.recorder.check(vu_id, &name, pass);
            Ok(pass)
        })?,
    )?;

    // sleep(seconds)
    g.set(
        "sleep",
        lua.create_async_function(|_, secs: f64| async move {
            if secs.is_finite() && secs > 0.0 {
                tokio::time::sleep(Duration::from_secs_f64(secs.min(86_400.0))).await;
            }
            Ok(())
        })?,
    )?;

    install_json(lua)?;
    Ok(())
}

/// Request name used in reports when the script does not give one: method + URL without query.
fn default_name(method: &str, url: &str) -> String {
    let base = url.split(['?', '#']).next().unwrap_or(url);
    format!("{method} {base}")
}

fn classify(e: &reqwest::Error) -> &'static str {
    if e.is_timeout() {
        "timeout"
    } else if e.is_connect() {
        "connection failed"
    } else if e.is_builder() {
        "invalid request"
    } else if e.is_body() || e.is_decode() {
        "response body error"
    } else if e.is_redirect() {
        "redirect error"
    } else {
        "request error"
    }
}

/// Error detail including the source chain, for the script.
fn describe(e: &reqwest::Error) -> String {
    let mut s = e.to_string();
    let mut src = std::error::Error::source(e);
    while let Some(c) = src {
        s.push_str(": ");
        s.push_str(&c.to_string());
        src = c.source();
    }
    s
}

thread_local! { static URL_CACHE: std::cell::RefCell<std::collections::HashMap<String, reqwest::Url>> = Default::default(); }
static EXP_URL_CACHE: std::sync::LazyLock<bool> = std::sync::LazyLock::new(|| std::env::var("SG_URL_CACHE").is_ok());
static EXP_NO_HDRS: std::sync::LazyLock<bool> = std::sync::LazyLock::new(|| std::env::var("SG_NO_HDRS").is_ok());
static EXP_NO_TIMEOUT: std::sync::LazyLock<bool> = std::sync::LazyLock::new(|| std::env::var("SG_NO_TIMEOUT").is_ok());

async fn do_request(
    lua: &Lua,
    sh: &Shared,
    vu_id: u64,
    method: &str,
    url: &str,
    body: Option<mlua::LuaString>,
    opts: Option<Table>,
) -> mlua::Result<Table> {
    let mut name: Option<String> = None;
    let mut timeout = sh.default_timeout;
    let mut discard_body = false;
    let mut headers: Vec<(String, String)> = Vec::new();
    if let Some(o) = &opts {
        name = o.get("name")?;
        if let Some(t) = o.get::<Option<f64>>("timeout")? {
            if t.is_finite() && t > 0.0 {
                timeout = Duration::from_secs_f64(t);
            }
        }
        discard_body = o.get::<Option<bool>>("discard_body")?.unwrap_or(false);
        if let Some(h) = o.get::<Option<Table>>("headers")? {
            for p in h.pairs::<String, String>() {
                headers.push(p?);
            }
        }
    }
    let name = name.unwrap_or_else(|| default_name(method, url));

    let res = lua.create_table()?;
    let method_parsed = reqwest::Method::from_bytes(method.to_ascii_uppercase().as_bytes())
        .map_err(|_| mlua::Error::runtime(format!("invalid HTTP method `{method}`")))?;
    let mut req = if *EXP_URL_CACHE {
        let u = URL_CACHE.with(|c| {
            let mut c = c.borrow_mut();
            if let Some(u) = c.get(url) { return Ok(u.clone()); }
            let u = reqwest::Url::parse(url).map_err(|e| mlua::Error::runtime(format!("invalid url: {e}")))?;
            if c.len() < 1000 { c.insert(url.to_string(), u.clone()); }
            Ok::<_, mlua::Error>(u)
        })?;
        sh.client.request(method_parsed, u)
    } else { sh.client.request(method_parsed, url) };
    if !*EXP_NO_TIMEOUT { req = req.timeout(timeout); }
    for (k, v) in headers {
        req = req.header(k, v);
    }
    if let Some(b) = body {
        req = req.body(b.as_bytes().to_vec());
    }

    let start = Instant::now();
    let outcome = async {
        let resp = req.send().await?;
        let status = resp.status().as_u16();
        let hdrs: Vec<(String, String)> = resp
            .headers()
            .iter()
            .map(|(k, v)| {
                (
                    k.as_str().to_string(),
                    String::from_utf8_lossy(v.as_bytes()).into_owned(),
                )
            })
            .collect();
        let bytes = resp.bytes().await?;
        Ok::<_, reqwest::Error>((status, hdrs, bytes))
    }
    .await;
    let elapsed = start.elapsed();
    let latency_us = elapsed.as_micros() as u64;
    res.set("duration_ms", elapsed.as_secs_f64() * 1000.0)?;
    res.set("name", name.as_str())?;

    match outcome {
        Ok((status, hdrs, bytes)) => {
            let err_label = (status >= 400).then(|| format!("HTTP {status}"));
            sh.recorder.request(
                vu_id,
                Sample {
                    name: &name,
                    latency_us,
                    status,
                    bytes: bytes.len() as u64,
                    error: err_label.as_deref(),
                },
            );
            res.set("status", status)?;
            res.set("ok", status < 400)?;
            let ht = lua.create_table()?;
            if !*EXP_NO_HDRS { for (k, v) in hdrs {
                ht.set(k, v)?;
            } }
            res.set("headers", ht)?;
            if !discard_body {
                res.set("body", lua.create_string(&bytes)?)?;
            }
            res.set("size", bytes.len())?;
        }
        Err(e) => {
            let kind = classify(&e);
            sh.recorder.request(
                vu_id,
                Sample {
                    name: &name,
                    latency_us,
                    status: 0,
                    bytes: 0,
                    error: Some(kind),
                },
            );
            res.set("status", 0)?;
            res.set("ok", false)?;
            res.set("error", format!("{kind}: {}", describe(&e)))?;
            res.set("headers", lua.create_table()?)?;
            res.set("body", "")?;
            res.set("size", 0)?;
        }
    }
    Ok(res)
}

/// First line of a Lua error, used to group identical script errors in reports.
pub fn error_key(e: &mlua::Error) -> String {
    let s = e.to_string();
    s.lines().next().unwrap_or("").trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_options() {
        let o = read_options(
            r#"options = { vusers = 7, duration = "2m", ramp_up = 3, iterations = 5 }
               function run(vu) end"#,
            "t",
        )
        .unwrap();
        assert_eq!(o.vusers, 7);
        assert_eq!(o.duration, Duration::from_secs(120));
        assert_eq!(o.ramp_up, Duration::from_secs(3));
        assert_eq!(o.iterations, Some(5));
    }

    #[test]
    fn rejects_unknown_option_and_missing_run() {
        assert!(read_options("options = { vuser = 1 } function run() end", "t").is_err());
        assert!(read_options("options = {}", "t").is_err());
        let e = read_options("function run( end", "t")
            .unwrap_err()
            .to_string();
        assert!(e.contains("failed to load"), "{e}");
    }

    #[test]
    fn json_null_is_nil_and_arrays_round_trip() {
        let lua = Lua::new();
        install_json(&lua).unwrap();
        let (is_nil, n): (bool, i64) = lua
            .load(r#"local d = json.decode('{"a":null,"b":[1,2]}') return d.a == nil, #d.b"#)
            .eval()
            .unwrap();
        assert!(is_nil);
        assert_eq!(n, 2);
        let out: Vec<String> = lua
            .load(
                r#"return {
                     json.encode({ list = json.array() }),
                     json.encode({ x = json.null }),
                     json.encode(json.decode('{"e":[]}')),
                   }"#,
            )
            .eval()
            .unwrap();
        assert_eq!(out, [r#"{"list":[]}"#, r#"{"x":null}"#, r#"{"e":[]}"#]);
    }

    #[test]
    fn url_encode_handles_utf8() {
        let lua = Lua::new();
        install_json(&lua).unwrap();
        let s: String = lua
            .load(r#"return url.encode("한 a/b?c=1&d~")"#)
            .eval()
            .unwrap();
        assert_eq!(s, "%ED%95%9C%20a%2Fb%3Fc%3D1%26d~");
    }

    #[test]
    fn default_names_strip_query() {
        assert_eq!(default_name("GET", "http://a/b?x=1"), "GET http://a/b");
    }
}
