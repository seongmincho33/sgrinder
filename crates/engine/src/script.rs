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
use crate::stats::{ErrorSample, Recorder, Sample, BODY_LIMIT};
use anyhow::{anyhow, Context, Result};
use bytes::Bytes;
use mlua::{
    chunk::ChunkMode, HookTriggers, Lua, LuaOptions, LuaSerdeExt, MultiValue, StdLib, Table, Value,
    VmState,
};
use std::collections::{BTreeMap, HashMap};
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// What a script can read besides its own source: `env.NAME` values, data files for
/// `data.csv` / `data.text` / `data.json`, and which values must never show up in
/// samples or error messages.
#[derive(Clone, Debug, Default)]
pub struct ScriptEnv {
    /// Exposed to the script as the read-only `env` table.
    pub env: BTreeMap<String, String>,
    /// Data files by the name the script uses (`data.csv("users.csv")`).
    pub files: BTreeMap<String, Arc<str>>,
    /// Fallback for names not in `files` (the CLI reads files next to the script).
    pub base_dir: Option<PathBuf>,
    /// Secret values; replaced with a mask in error samples and script errors.
    pub secrets: Vec<String>,
    /// This process's slot among the agents of one test: (index, count). Lets
    /// `dataset:next()` hand out different rows on every agent.
    pub partition: (u64, u64),
    /// Exposed to the script as the global string `param`.
    pub param: String,
    /// Host names pinned to an address, like lines in a hosts file. The Host header and
    /// TLS server name stay the original name.
    pub hosts: Vec<(String, IpAddr)>,
}

const MASK: &str = "••••";

impl ScriptEnv {
    /// Replaces every secret value (4+ characters) with a mask.
    pub fn mask(&self, s: &str) -> String {
        let mut out = s.to_string();
        for v in &self.secrets {
            if v.len() >= 4 && out.contains(v.as_str()) {
                out = out.replace(v.as_str(), MASK);
            }
        }
        out
    }

    fn file(&self, name: &str) -> Result<Arc<str>> {
        if let Some(f) = self.files.get(name) {
            return Ok(f.clone());
        }
        if let Some(dir) = &self.base_dir {
            let p = dir.join(name);
            let text = std::fs::read_to_string(&p)
                .with_context(|| format!("cannot read data file {}", p.display()))?;
            return Ok(text.into());
        }
        Err(anyhow!(
            "data file `{name}` not found (upload it next to the script)"
        ))
    }
}

/// A parsed CSV file, shared by every vuser of the process.
pub struct Dataset {
    pub headers: Option<Vec<String>>,
    pub rows: Vec<Vec<String>>,
    cursor: AtomicU64,
}

/// State shared by every vuser in one process.
pub struct Shared {
    pub recorder: Arc<Recorder>,
    pub client: reqwest::Client,
    pub default_timeout: Duration,
    /// How long a request must have waited to count as failed when it is cut off.
    graceful_stop: Duration,
    /// Set when the graceful-stop window is over; running Lua code is interrupted.
    pub hard_stop: AtomicBool,
    pub senv: ScriptEnv,
    datasets: Mutex<HashMap<(String, bool), Arc<Dataset>>>,
}

impl Shared {
    pub fn new(recorder: Arc<Recorder>, opts: &Options) -> Result<Self> {
        Self::with_env(recorder, opts, ScriptEnv::default())
    }

    pub fn with_env(recorder: Arc<Recorder>, opts: &Options, senv: ScriptEnv) -> Result<Self> {
        let mut client = reqwest::Client::builder()
            .tcp_nodelay(true)
            .pool_max_idle_per_host(opts.vusers.min(100_000) as usize)
            .pool_idle_timeout(Duration::from_secs(90))
            .connect_timeout(opts.timeout.min(Duration::from_secs(10)))
            .tls_danger_accept_invalid_certs(opts.insecure)
            .user_agent(concat!("sgrinder/", env!("CARGO_PKG_VERSION")));
        if !senv.hosts.is_empty() {
            // A proxy would resolve the name itself and undo the pin.
            client = client.no_proxy();
        }
        for (host, ip) in &senv.hosts {
            // Port 0: keep the port of the URL.
            client = client.resolve(&host.to_ascii_lowercase(), SocketAddr::new(*ip, 0));
        }
        let client = client.build().context("failed to build HTTP client")?;
        Ok(Self {
            recorder,
            client,
            default_timeout: opts.timeout,
            graceful_stop: opts.graceful_stop,
            hard_stop: AtomicBool::new(false),
            senv,
            datasets: Mutex::new(HashMap::new()),
        })
    }

    /// Parses a CSV file once per process; later calls share the result.
    fn dataset(&self, name: &str, header: bool) -> Result<Arc<Dataset>> {
        let key = (name.to_string(), header);
        if let Some(d) = self
            .datasets
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(&key)
        {
            return Ok(d.clone());
        }
        let text = self.senv.file(name)?;
        let mut rows = parse_csv(&text);
        let headers = if header && !rows.is_empty() {
            Some(rows.remove(0))
        } else {
            None
        };
        let d = Arc::new(Dataset {
            headers,
            rows,
            cursor: AtomicU64::new(0),
        });
        self.datasets
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(key, d.clone());
        Ok(d)
    }
}

/// RFC 4180 CSV: quoted fields, doubled quotes, CRLF or LF line ends, a BOM. Blank
/// lines are skipped.
pub fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut rows = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    let mut any = false;
    while let Some(c) = chars.next() {
        if quoted {
            match c {
                '"' if chars.peek() == Some(&'"') => {
                    chars.next();
                    field.push('"');
                }
                '"' => quoted = false,
                _ => field.push(c),
            }
            continue;
        }
        match c {
            '"' => {
                quoted = true;
                any = true;
            }
            ',' => {
                row.push(std::mem::take(&mut field));
                any = true;
            }
            '\r' => {}
            '\n' => {
                if any || !field.is_empty() {
                    row.push(std::mem::take(&mut field));
                    rows.push(std::mem::take(&mut row));
                }
                any = false;
            }
            _ => {
                field.push(c);
                any = true;
            }
        }
    }
    if any || !field.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Small per-thread xorshift; good enough to pick random rows.
fn rand_u64() -> u64 {
    use std::cell::Cell;
    thread_local! {
        static S: Cell<u64> = Cell::new(
            SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(1) | 1
        );
    }
    S.with(|s| {
        let mut x = s.get();
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        s.set(x);
        x
    })
}

fn is_sensitive_header(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    [
        "authorization",
        "cookie",
        "token",
        "secret",
        "password",
        "api-key",
        "apikey",
        "session",
    ]
    .iter()
    .any(|k| n.contains(k))
}

/// Owned name/value pairs, only built for the rare error sample.
fn header_pairs(h: &reqwest::header::HeaderMap) -> Vec<(String, String)> {
    h.iter()
        .map(|(k, v)| {
            (
                k.as_str().to_string(),
                String::from_utf8_lossy(v.as_bytes()).into_owned(),
            )
        })
        .collect()
}

fn mask_headers(senv: &ScriptEnv, h: &[(String, String)]) -> Vec<(String, String)> {
    h.iter()
        .map(|(k, v)| {
            let v = if is_sensitive_header(k) {
                MASK.to_string()
            } else {
                senv.mask(v)
            };
            (k.clone(), v)
        })
        .collect()
}

fn clip_body(senv: &ScriptEnv, b: &[u8]) -> String {
    let cut = &b[..b.len().min(BODY_LIMIT)];
    senv.mask(&String::from_utf8_lossy(cut))
}

/// A Lua VM that cannot start programs, open files or load native code. Scripts reach the
/// outside world only through the API installed on top of it (`http`, `data`, `env`).
fn sandboxed_lua() -> mlua::Result<Lua> {
    let lua = Lua::new_with(
        StdLib::COROUTINE
            | StdLib::TABLE
            | StdLib::STRING
            | StdLib::UTF8
            | StdLib::MATH
            | StdLib::OS,
        LuaOptions::default(),
    )?;
    let g = lua.globals();
    let full_os: Table = g.get("os")?;
    let os = lua.create_table()?;
    for f in ["clock", "date", "difftime", "time"] {
        os.set(f, full_os.get::<Value>(f)?)?;
    }
    // sgrinder's own variables may hold keys (SGRINDER_SECRET_KEY).
    os.set(
        "getenv",
        lua.create_function(|_, name: String| {
            if name.to_ascii_uppercase().starts_with("SGRINDER_") {
                return Ok(None);
            }
            Ok(std::env::var(name).ok())
        })?,
    )?;
    g.set("os", os)?;
    g.set("dofile", Value::Nil)?;
    g.set("loadfile", Value::Nil)?;
    // Lua does not verify precompiled chunks, and a crafted one can corrupt memory.
    lua.load(
        r#"local load_any = load
        function load(chunk, name, _, ...) return load_any(chunk, name, "t", ...) end"#,
    )
    .set_name("=sgrinder")
    .exec()?;
    Ok(lua)
}

/// Limits for `read_options`, which runs a script's top-level code on the controller.
const LOAD_TIME_LIMIT: Duration = Duration::from_secs(2);
const LOAD_MEMORY_LIMIT: usize = 256 * 1024 * 1024;

fn limit_load(lua: &Lua, time: Duration) -> mlua::Result<()> {
    lua.set_memory_limit(LOAD_MEMORY_LIMIT)?;
    let deadline = Instant::now() + time;
    let too_slow = || mlua::Error::runtime("the script takes too long to load");
    lua.set_global_hook(
        HookTriggers::new().every_nth_instruction(100_000),
        move |lua, _| {
            if Instant::now() < deadline {
                return Ok(VmState::Continue);
            }
            // From here every instruction fails, so a script cannot outlast the limit by
            // catching the error with `pcall` in a loop.
            lua.set_global_hook(HookTriggers::new().every_nth_instruction(1), move |_, _| {
                Err(too_slow())
            })?;
            Err(too_slow())
        },
    )
}

/// Reads the `options` table from a script without running any vuser code.
pub fn read_options(source: &str, chunk_name: &str) -> Result<Options> {
    let lua = sandboxed_lua()?;
    install_stub_api(&lua)?;
    limit_load(&lua, LOAD_TIME_LIMIT)?;
    lua.load(source)
        .set_mode(ChunkMode::Text)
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
            "rate" => {
                o.rate = Some(match v {
                    Value::Integer(i) => i as f64,
                    Value::Number(n) => n,
                    _ => {
                        return Err(anyhow!(
                            "options.rate must be a number (iterations per second)"
                        ))
                    }
                })
            }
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
    // While only reading options, `env.X` is "" and data files are empty, so top-level
    // code such as `local base = env.BASE_URL .. "/api"` loads without the real values.
    let env = lua.create_table()?;
    let mt = lua.create_table()?;
    mt.set("__index", lua.create_function(|_, _: MultiValue| Ok(""))?)?;
    env.set_metatable(Some(mt))?;
    g.set("env", env)?;
    g.set("param", "")?;
    let data = lua.create_table()?;
    let empty_ds = lua.create_function(|lua, _: MultiValue| {
        let t = lua.create_table()?;
        let zero = lua.create_function(|_, _: MultiValue| Ok(0))?;
        let nil = lua.create_function(|_, _: MultiValue| Ok(Value::Nil))?;
        t.set("len", zero)?;
        for m in ["get", "next", "random", "for_vu"] {
            t.set(m, nil.clone())?;
        }
        Ok(t)
    })?;
    data.set("csv", empty_ds)?;
    data.set("text", lua.create_function(|_, _: MultiValue| Ok(""))?)?;
    data.set(
        "json",
        lua.create_function(|_, _: MultiValue| Ok(Value::Nil))?,
    )?;
    g.set("data", data)?;
    install_json(lua)?;
    Ok(())
}

/// Names of the data files a script reads with literal names, e.g. `data.csv("users.csv")`.
/// The controller uses this to send those files to agents with the script.
pub fn data_file_names(source: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for f in ["data.csv(", "data.text(", "data.json("] {
        let mut rest = source;
        while let Some(i) = rest.find(f) {
            rest = &rest[i + f.len()..];
            let t = rest.trim_start();
            let Some(q) = t.chars().next().filter(|c| *c == '"' || *c == '\'') else {
                continue;
            };
            if let Some(end) = t[1..].find(q) {
                let name = &t[1..1 + end];
                if !name.is_empty() && !out.iter().any(|n| n == name) {
                    out.push(name.to_string());
                }
            }
        }
    }
    out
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
    let lua = sandboxed_lua()?;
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
        .set_mode(ChunkMode::Text)
        .set_name(chunk_name)
        .exec()
        .map_err(|e| anyhow!("script failed to load:\n{e}"))?;
    // Every request leaves short-lived garbage (response table, body string). The default
    // incremental GC lets each VM's heap grow to twice its live size before collecting,
    // which at 10k vusers was ~800 MB of garbage; generational mode cut peak RSS by ~40%.
    // Switched only after the script has loaded: set right after `Lua::new()` it had no
    // measurable effect on peak RSS.
    lua.gc_set_mode(mlua::prelude::LuaGcMode::Generational(
        mlua::prelude::LuaGcGenParams::default(),
    ));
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

    // check(condition, name, res?) -> condition as boolean. When it fails and the
    // response is given, the response is kept as an error sample.
    let sh = shared.clone();
    g.set(
        "check",
        lua.create_function(
            move |_, (cond, name, res): (Value, Option<String>, Option<Table>)| {
                let pass = !matches!(cond, Value::Nil | Value::Boolean(false));
                let name = name.unwrap_or_else(|| "check".into());
                sh.recorder.check(vu_id, &name, pass);
                if !pass {
                    if let Some(r) = res {
                        let req_name: String = r.get::<Option<String>>("name")?.unwrap_or_default();
                        let error = format!("check: {name}");
                        sh.recorder.error_sample(&req_name, &error, || {
                            let mut headers = Vec::new();
                            if let Ok(Some(h)) = r.get::<Option<Table>>("headers") {
                                for (k, v) in h.pairs::<String, String>().flatten() {
                                    headers.push((k, v));
                                }
                            }
                            let body: Option<mlua::LuaString> = r.get("body").ok().flatten();
                            let body = body.map(|b| b.as_bytes().to_vec()).unwrap_or_default();
                            ErrorSample {
                                at_unix_ms: now_unix_ms(),
                                vu: vu_id,
                                name: req_name.clone(),
                                method: r
                                    .get::<Option<String>>("method")
                                    .ok()
                                    .flatten()
                                    .unwrap_or_default(),
                                url: sh.senv.mask(
                                    &r.get::<Option<String>>("url")
                                        .ok()
                                        .flatten()
                                        .unwrap_or_default(),
                                ),
                                status: r.get::<Option<u16>>("status").ok().flatten().unwrap_or(0),
                                error: error.clone(),
                                detail: String::new(),
                                duration_ms: r
                                    .get::<Option<f64>>("duration_ms")
                                    .ok()
                                    .flatten()
                                    .unwrap_or(0.0),
                                request_headers: vec![],
                                request_body: String::new(),
                                request_bytes: 0,
                                response_headers: mask_headers(&sh.senv, &headers),
                                response_body: clip_body(&sh.senv, &body),
                                response_bytes: body.len() as u64,
                            }
                        });
                    }
                }
                Ok(pass)
            },
        )?,
    )?;

    // env.NAME: values from the test settings (secrets included). Read-only.
    let env = lua.create_table()?;
    for (k, v) in &shared.senv.env {
        env.set(k.as_str(), v.as_str())?;
    }
    let mt = lua.create_table()?;
    mt.set(
        "__newindex",
        lua.create_function(|_, _: MultiValue| -> mlua::Result<()> {
            Err(mlua::Error::runtime("env is read-only"))
        })?,
    )?;
    let ro = lua.create_table()?;
    mt.set("__index", env)?;
    ro.set_metatable(Some(mt))?;
    g.set("env", ro)?;
    g.set("param", shared.senv.param.as_str())?;

    install_data(lua, shared.clone())?;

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

/// Error kind of a request that was still waiting when the test cut it off.
pub const NO_RESPONSE: &str = "no response";

/// Records a request that is dropped before it completes, which happens when the
/// graceful-stop window after the end of the test is over. Without this, a server that
/// stops answering would vanish from the report and the test would look healthy.
///
/// A request that waited at least the graceful-stop time counts as failed, with the time
/// it waited as its latency (the real one is longer). A shorter wait proves nothing
/// about the server, so it is only counted as unfinished.
struct CutOff<'a> {
    armed: bool,
    start: Instant,
    sh: &'a Shared,
    vu_id: u64,
    name: &'a str,
    method: &'a str,
    url: &'a str,
    headers: &'a [(String, String)],
    body: Option<&'a Bytes>,
}

impl Drop for CutOff<'_> {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        let (sh, waited) = (self.sh, self.start.elapsed());
        if sh.graceful_stop.is_zero() || waited < sh.graceful_stop {
            sh.recorder.unfinished(self.vu_id);
            return;
        }
        sh.recorder
            .error_sample(self.name, NO_RESPONSE, || ErrorSample {
                at_unix_ms: now_unix_ms(),
                vu: self.vu_id,
                name: self.name.to_string(),
                method: self.method.to_ascii_uppercase(),
                url: sh.senv.mask(self.url),
                error: NO_RESPONSE.to_string(),
                detail: format!(
                    "still waiting after {:.1} s when the test ended",
                    waited.as_secs_f64()
                ),
                duration_ms: waited.as_secs_f64() * 1000.0,
                request_headers: mask_headers(&sh.senv, self.headers),
                request_body: self
                    .body
                    .map(|b| clip_body(&sh.senv, b))
                    .unwrap_or_default(),
                request_bytes: self.body.map_or(0, |b| b.len() as u64),
                ..Default::default()
            });
        sh.recorder.request(
            self.vu_id,
            Sample {
                name: self.name,
                latency_us: waited.as_micros() as u64,
                ttfb_us: None,
                status: 0,
                bytes: 0,
                error: Some(NO_RESPONSE),
            },
        );
    }
}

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
    let mut req = sh.client.request(method_parsed, url).timeout(timeout);
    for (k, v) in &headers {
        req = req.header(k.as_str(), v.as_str());
    }
    // `Bytes` lets an error sample keep the body without a second copy.
    let body: Option<Bytes> = body.map(|b| Bytes::from(b.as_bytes().to_vec()));
    if let Some(b) = &body {
        req = req.body(b.clone());
    }

    let start = Instant::now();
    let mut cut_off = CutOff {
        armed: true,
        start,
        sh,
        vu_id,
        name: &name,
        method,
        url,
        headers: &headers,
        body: body.as_ref(),
    };
    let mut ttfb_us = None;
    let outcome = async {
        let resp = req.send().await?;
        ttfb_us = Some(start.elapsed().as_micros() as u64);
        let status = resp.status().as_u16();
        let mut resp = resp;
        let hdrs = std::mem::take(resp.headers_mut());
        let bytes = resp.bytes().await?;
        Ok::<_, reqwest::Error>((status, hdrs, bytes))
    }
    .await;
    cut_off.armed = false;
    let elapsed = start.elapsed();
    let latency_us = elapsed.as_micros() as u64;
    res.set("duration_ms", elapsed.as_secs_f64() * 1000.0)?;
    res.set("name", name.as_str())?;
    res.set("method", method)?;
    res.set("url", url)?;

    match outcome {
        Ok((status, hdrs, bytes)) => {
            let err_label = (status >= 400).then(|| format!("HTTP {status}"));
            if let Some(err) = &err_label {
                sh.recorder.error_sample(&name, err, || ErrorSample {
                    at_unix_ms: now_unix_ms(),
                    vu: vu_id,
                    name: name.clone(),
                    method: method.to_ascii_uppercase(),
                    url: sh.senv.mask(url),
                    status,
                    error: err.clone(),
                    detail: String::new(),
                    duration_ms: elapsed.as_secs_f64() * 1000.0,
                    request_headers: mask_headers(&sh.senv, &headers),
                    request_body: body
                        .as_deref()
                        .map(|b| clip_body(&sh.senv, b))
                        .unwrap_or_default(),
                    request_bytes: body.as_ref().map_or(0, |b| b.len() as u64),
                    response_headers: mask_headers(&sh.senv, &header_pairs(&hdrs)),
                    response_body: clip_body(&sh.senv, &bytes),
                    response_bytes: bytes.len() as u64,
                });
            }
            sh.recorder.request(
                vu_id,
                Sample {
                    name: &name,
                    latency_us,
                    ttfb_us,
                    status,
                    bytes: bytes.len() as u64,
                    error: err_label.as_deref(),
                },
            );
            res.set("status", status)?;
            res.set("ok", status < 400)?;
            let ht = lua.create_table()?;
            for (k, v) in hdrs.iter() {
                ht.set(k.as_str(), String::from_utf8_lossy(v.as_bytes()).as_ref())?;
            }
            res.set("headers", ht)?;
            if !discard_body {
                res.set("body", lua.create_string(&bytes)?)?;
            }
            res.set("size", bytes.len())?;
        }
        Err(e) => {
            let kind = classify(&e);
            sh.recorder.error_sample(&name, kind, || ErrorSample {
                at_unix_ms: now_unix_ms(),
                vu: vu_id,
                name: name.clone(),
                method: method.to_ascii_uppercase(),
                url: sh.senv.mask(url),
                status: 0,
                error: kind.to_string(),
                detail: sh.senv.mask(&describe(&e)),
                duration_ms: elapsed.as_secs_f64() * 1000.0,
                request_headers: mask_headers(&sh.senv, &headers),
                request_body: body
                    .as_deref()
                    .map(|b| clip_body(&sh.senv, b))
                    .unwrap_or_default(),
                request_bytes: body.as_ref().map_or(0, |b| b.len() as u64),
                response_headers: vec![],
                response_body: String::new(),
                response_bytes: 0,
            });
            sh.recorder.request(
                vu_id,
                Sample {
                    name: &name,
                    latency_us,
                    ttfb_us,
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

/// `data.csv(name, {header = true})`, `data.text(name)`, `data.json(name)`.
///
/// A dataset object has `:len()`, `:get(i)` (1-based), `:next()` (rows in turn, shared by
/// every vuser and split across agents so each row goes out once per round),
/// `:random()` and `:for_vu(vu)` (a fixed row per vuser, unique while vusers <= rows).
/// Rows are tables keyed by the header names, or arrays when `header = false`.
fn install_data(lua: &Lua, shared: Arc<Shared>) -> mlua::Result<()> {
    let data = lua.create_table()?;
    let sh = shared.clone();
    data.set(
        "csv",
        lua.create_function(move |lua, (name, o): (String, Option<Table>)| {
            let header = match &o {
                Some(t) => t.get::<Option<bool>>("header")?.unwrap_or(true),
                None => true,
            };
            let ds = sh
                .dataset(&name, header)
                .map_err(|e| mlua::Error::runtime(format!("data.csv: {e:#}")))?;
            dataset_object(lua, ds, sh.senv.partition)
        })?,
    )?;
    let sh = shared.clone();
    data.set(
        "text",
        lua.create_function(move |_, name: String| {
            sh.senv
                .file(&name)
                .map(|t| t.to_string())
                .map_err(|e| mlua::Error::runtime(format!("data.text: {e:#}")))
        })?,
    )?;
    let sh = shared;
    data.set(
        "json",
        lua.create_function(move |lua, name: String| {
            let t = sh
                .senv
                .file(&name)
                .map_err(|e| mlua::Error::runtime(format!("data.json: {e:#}")))?;
            let decode: mlua::Function = lua.globals().get::<Table>("json")?.get("decode")?;
            decode.call::<Value>(t.to_string())
        })?,
    )?;
    lua.globals().set("data", data)
}

fn row_value(lua: &Lua, ds: &Dataset, i: usize) -> mlua::Result<Value> {
    let Some(row) = ds.rows.get(i) else {
        return Ok(Value::Nil);
    };
    let t = lua.create_table()?;
    match &ds.headers {
        Some(h) => {
            for (k, v) in h.iter().zip(row.iter()) {
                t.set(k.as_str(), v.as_str())?;
            }
        }
        None => {
            for (j, v) in row.iter().enumerate() {
                t.set(j + 1, v.as_str())?;
            }
        }
    }
    Ok(Value::Table(t))
}

fn dataset_object(lua: &Lua, ds: Arc<Dataset>, (part, parts): (u64, u64)) -> mlua::Result<Table> {
    let t = lua.create_table()?;
    let n = ds.rows.len();
    t.set("len", lua.create_function(move |_, _: MultiValue| Ok(n))?)?;
    let d = ds.clone();
    t.set(
        "get",
        lua.create_function(move |lua, (_, i): (Value, i64)| {
            if i < 1 {
                return Ok(Value::Nil);
            }
            row_value(lua, &d, (i - 1) as usize)
        })?,
    )?;
    let d = ds.clone();
    let parts = parts.max(1);
    t.set(
        "next",
        lua.create_function(move |lua, _: MultiValue| {
            if d.rows.is_empty() {
                return Ok(Value::Nil);
            }
            let c = d.cursor.fetch_add(1, Ordering::Relaxed);
            let i = (c * parts + part) % d.rows.len() as u64;
            row_value(lua, &d, i as usize)
        })?,
    )?;
    let d = ds.clone();
    t.set(
        "random",
        lua.create_function(move |lua, _: MultiValue| {
            if d.rows.is_empty() {
                return Ok(Value::Nil);
            }
            row_value(lua, &d, (rand_u64() % d.rows.len() as u64) as usize)
        })?,
    )?;
    let d = ds;
    t.set(
        "for_vu",
        lua.create_function(move |lua, (_, vu): (Value, Table)| {
            if d.rows.is_empty() {
                return Ok(Value::Nil);
            }
            let id: u64 = vu.get("id")?;
            row_value(
                lua,
                &d,
                (id.saturating_sub(1) % d.rows.len() as u64) as usize,
            )
        })?,
    )?;
    let mt = lua.create_table()?;
    mt.set("__len", lua.create_function(move |_, _: MultiValue| Ok(n))?)?;
    t.set_metatable(Some(mt))?;
    Ok(t)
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
    fn scripts_cannot_reach_the_machine() {
        let lua = sandboxed_lua().unwrap();
        let gone: Vec<String> = lua
            .load(
                r#"local left = {}
                for _, name in ipairs({ "io", "require", "package", "debug", "dofile", "loadfile" }) do
                  if _G[name] ~= nil then left[#left + 1] = name end
                end
                for name in pairs(os) do left[#left + 1] = "os." .. name end
                table.sort(left)
                return left"#,
            )
            .eval()
            .unwrap();
        assert_eq!(
            gone,
            ["os.clock", "os.date", "os.difftime", "os.getenv", "os.time"]
        );
        let (text, binary): (i64, bool) = lua
            .load(
                r#"local bytecode = string.dump(function() return 1 end)
                return load("return x", "t", "t", { x = 7 })(), load(bytecode, "b", "b") == nil"#,
            )
            .eval()
            .unwrap();
        assert_eq!(text, 7);
        assert!(binary, "precompiled chunks must be refused");
    }

    #[test]
    fn own_settings_are_hidden_from_getenv() {
        std::env::set_var("SGRINDER_TEST_SECRET", "hidden");
        std::env::set_var("SCRIPT_TEST_URL", "http://a");
        let lua = sandboxed_lua().unwrap();
        let (own, other): (Option<String>, Option<String>) = lua
            .load(r#"return os.getenv("SGRINDER_TEST_SECRET"), os.getenv("SCRIPT_TEST_URL")"#)
            .eval()
            .unwrap();
        assert_eq!(own, None);
        assert_eq!(other.as_deref(), Some("http://a"));
    }

    #[test]
    fn loading_a_script_has_side_effect_and_time_limits() {
        let e = read_options(r#"os.execute("true") function run() end"#, "t").unwrap_err();
        assert!(e.to_string().contains("failed to load"), "{e}");
        // Also when the script catches the error and carries on.
        for src in [
            "while true do end",
            "while true do pcall(function() while true do end end) end",
            "while true do coroutine.wrap(function() pcall(function() while true do end end) end)() end",
        ] {
            let started = Instant::now();
            let e = read_options(src, "t").unwrap_err().to_string();
            assert!(e.contains("too long to load"), "{e}");
            assert!(started.elapsed() < Duration::from_secs(20));
        }
        let e =
            read_options(r#"local s = ("x"):rep(1 << 30) function run() end"#, "t").unwrap_err();
        assert!(e.to_string().contains("memory"), "{e}");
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
