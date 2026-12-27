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

use crate::http::{parse_method, Call, Client, Failure, Reply, Session, Timing};
use crate::options::{parse_duration, Options};
use crate::stats::{ErrorSample, Recorder, Sample, BODY_LIMIT};
use anyhow::{anyhow, Context, Result};
use bstr::BStr;
use bytes::Bytes;
use hyper::Method;
use mlua::{
    chunk::ChunkMode, HookTriggers, IntoLuaMulti, LightUserData, Lua, LuaOptions, LuaSerdeExt,
    MultiValue, StdLib, Table, Value, VmState,
};
use std::collections::{BTreeMap, HashMap};
use std::net::IpAddr;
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

/// Longest `sleep` or request timeout a script can ask for (one day).
const MAX_WAIT_SECS: f64 = 86_400.0;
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
    pub client: Client,
    pub default_timeout: Duration,
    /// Set when no new iterations may start. Vusers check this before every iteration, so
    /// it is not a `CancellationToken`, whose check takes a lock shared by all of them.
    pub stopping: AtomicBool,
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
        Ok(Self {
            recorder,
            client: Client::new(opts, &senv.hosts)?,
            default_timeout: opts.timeout,
            stopping: AtomicBool::new(false),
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
fn header_pairs(r: &Reply) -> Vec<(String, String)> {
    r.headers()
        .map(|(k, v)| (k.to_string(), String::from_utf8_lossy(v).into_owned()))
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

/// What the API functions of one vuser need.
struct Vuser {
    id: u64,
    shared: Arc<Shared>,
    http: Session,
    /// The operation the script is waiting for, see [`Vm::drive`].
    waiting: Mutex<Option<Wait>>,
}

/// Something that takes time. The script's coroutine yields until it is done.
enum Wait {
    Http(HttpRequest),
    Sleep(Duration),
}

struct HttpRequest {
    /// As written in the script; `verb` is the parsed form.
    method: String,
    verb: Method,
    url: String,
    name: String,
    headers: Vec<(String, String)>,
    // `Bytes` lets an error sample keep the body without a second copy.
    body: Option<Bytes>,
    timeout: Duration,
    discard_body: bool,
}

/// What an HTTP call hands back to the script, in the order `send` in [`API`] takes it:
/// duration_ms, status, headers, body, size, error.
type HttpResult<'a> = (f64, u16, Table, Option<&'a BStr>, usize, Option<String>);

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
    for m in [
        "get",
        "post",
        "put",
        "patch",
        "delete",
        "head",
        "request",
        "clear_cookies",
    ] {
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
    lua: Lua,
    vuser: Arc<Vuser>,
    vu: Table,
    init: Option<mlua::Function>,
    run: mlua::Function,
    /// `iterate` in [`API`].
    iterate: mlua::Function,
    /// The coroutine that ran the previous iteration, waiting to run the next one.
    coroutine: Option<mlua::Thread>,
}

/// What a coroutine yields when it has something to wait for, and when an iteration is
/// over. Only the addresses matter; scripts cannot create these values, so they cannot
/// fake them.
fn signals() -> [LightUserData; 2] {
    static SIGNALS: [u8; 2] = [0; 2];
    [0, 1].map(|i| LightUserData(std::ptr::from_ref(&SIGNALS[i]).cast_mut().cast()))
}

impl Vm {
    /// Calls the script's `init(vu)`, if it has one.
    pub async fn init(&mut self) -> mlua::Result<()> {
        let Some(init) = &self.init else {
            return Ok(());
        };
        let co = self.lua.create_thread(self.iterate.clone())?;
        self.drive(&co, (init, &self.vu, 0)).await
    }

    /// Calls the script's `run(vu)`.
    pub async fn run(&mut self, iteration: u64) -> mlua::Result<()> {
        // Taken out, so a coroutine that failed or was abandoned is never used again.
        let co = match self.coroutine.take() {
            Some(co) => {
                self.drive(&co, iteration).await?;
                co
            }
            None => {
                let co = self.lua.create_thread(self.iterate.clone())?;
                self.drive(&co, (&self.run, &self.vu, iteration)).await?;
                co
            }
        };
        self.coroutine = Some(co);
        Ok(())
    }

    /// Resumes the coroutine until the iteration is over. When the script does something
    /// that takes time, the API function stores it in `waiting` and yields; it is carried
    /// out here and the coroutine is resumed with the result. Lua is therefore entered
    /// only when there is something for the script to do, not on every wake-up of the
    /// task.
    async fn drive(&self, co: &mlua::Thread, args: impl IntoLuaMulti) -> mlua::Result<()> {
        let [_, done] = signals();
        self.vuser.take_wait();
        let mut yielded: Value = co.resume(args)?;
        loop {
            yielded = match self.vuser.take_wait() {
                Some(Wait::Http(req)) => {
                    let (time, outcome) = self.vuser.send(&req).await;
                    co.resume(self.vuser.finish(&self.lua, &req, time, &outcome)?)?
                }
                Some(Wait::Sleep(d)) => {
                    tokio::time::sleep(d).await;
                    co.resume(())?
                }
                None if matches!(yielded, Value::LightUserData(p) if p == done) => {
                    return Ok(());
                }
                // The script itself called `coroutine.yield()` outside of any coroutine
                // of its own: let other vusers run, then go on.
                None => {
                    tokio::task::yield_now().await;
                    co.resume(())?
                }
            };
        }
    }
}

/// The Lua side of the API functions that wait. They run in the script's coroutine:
/// `http_start` and `sleep_start` check the arguments and note what to wait for, then
/// `yield` hands control to [`Vm::drive`].
///
/// A script may call these functions inside a coroutine of its own. The yield then
/// arrives at the script's `coroutine.resume`, so `resume` and `wrap` are replaced with
/// versions that pass it on to the vuser's coroutine.
const API: &str = r#"
local http_start, sleep_start, WAIT, DONE = ...
local yield, resume, create = coroutine.yield, coroutine.resume, coroutine.create
local error, type, pack, unpack = error, type, table.pack, table.unpack

local function send(method, url, body, opts)
  local name
  if opts == nil then
    name = http_start(url, body, method)
  elseif type(opts) == "table" then
    name = opts.name
    -- Returns the name in use, or nothing if that is the string passed in.
    name = http_start(url, body, method, name, opts.timeout, opts.discard_body, opts.headers) or name
  else
    error("http: options must be a table, got " .. type(opts), 3)
  end
  local ms, status, headers, body, size, err = yield(WAIT)
  return {
    status = status, ok = status ~= 0 and status < 400, body = body, headers = headers,
    duration_ms = ms, size = size, error = err, name = name, method = method, url = url,
  }
end

http = {
  get = function(url, opts) return (send("GET", url, nil, opts)) end,
  head = function(url, opts) return (send("HEAD", url, nil, opts)) end,
  delete = function(url, opts) return (send("DELETE", url, nil, opts)) end,
  post = function(url, body, opts) return (send("POST", url, body, opts)) end,
  put = function(url, body, opts) return (send("PUT", url, body, opts)) end,
  patch = function(url, body, opts) return (send("PATCH", url, body, opts)) end,
  -- http.request{ method=, url=, body=, headers=, name=, timeout=, discard_body= }
  request = function(t)
    if type(t) ~= "table" then error("http.request: expected a table", 2) end
    if t.url == nil then error("http.request: `url` is required", 2) end
    return (send(t.method or "GET", t.url, t.body, t))
  end,
}

function sleep(seconds)
  sleep_start(seconds)
  yield(WAIT)
end

local function pass_on(co, ok, first, ...)
  if ok and first == WAIT then
    return pass_on(co, resume(co, yield(WAIT)))
  end
  return ok, first, ...
end

function coroutine.resume(co, ...)
  return pass_on(co, resume(co, ...))
end

function coroutine.wrap(f)
  local co = create(f)
  return function(...)
    local r = pack(pass_on(co, resume(co, ...)))
    if not r[1] then error(r[2], 2) end
    return unpack(r, 2, r.n)
  end
end

-- The body of a vuser's coroutine: one iteration per resume.
return function(f, vu, iteration)
  while true do
    vu.iteration = iteration
    f(vu)
    iteration = yield(DONE)
  end
end
"#;

pub fn new_vm(source: &str, chunk_name: &str, shared: Arc<Shared>, vu_id: u64) -> Result<Vm> {
    let lua = sandboxed_lua()?;
    let vuser = Arc::new(Vuser {
        id: vu_id,
        shared: shared.clone(),
        http: Session::default(),
        waiting: Mutex::new(None),
    });
    let iterate = install_api(&lua, vuser.clone())?;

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
    // Switched only after the script has loaded: set right after creating the VM it had no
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
    Ok(Vm {
        lua,
        vuser,
        vu,
        init,
        run,
        iterate,
        coroutine: None,
    })
}

/// Installs the API and returns the function that runs iterations.
fn install_api(lua: &Lua, vuser: Arc<Vuser>) -> mlua::Result<mlua::Function> {
    let g = lua.globals();
    let shared = vuser.shared.clone();
    let vu_id = vuser.id;

    let vu = vuser.clone();
    let http_start = lua.create_function(
        move |lua,
              (url, body, method, name, timeout, discard_body, headers): (
            String,
            Option<mlua::LuaString>,
            String,
            Value,
            Value,
            Option<bool>,
            Value,
        )| {
            let named = name.is_string();
            let req = HttpRequest::new(
                method,
                url,
                body,
                HttpOptions {
                    name: option(lua, "name", name)?,
                    timeout: option(lua, "timeout", timeout)?,
                    discard_body: discard_body.unwrap_or(false),
                    headers: option(lua, "headers", headers)?,
                },
                vu.shared.default_timeout,
            )?;
            // The script already has the string it passed in.
            let name = (!named).then(|| req.name.clone());
            vu.wait_for(Wait::Http(req));
            Ok(name)
        },
    )?;
    // sleep(seconds)
    let cookies = vuser.http.cookies.clone();
    let sleep_start = lua.create_function(move |_, secs: f64| {
        let secs = if secs.is_finite() { secs } else { 0.0 };
        vuser.wait_for(Wait::Sleep(Duration::from_secs_f64(
            secs.clamp(0.0, MAX_WAIT_SECS),
        )));
        Ok(())
    })?;
    let [wait, done] = signals();
    let iterate =
        lua.load(API)
            .set_name("=sgrinder")
            .call((http_start, sleep_start, wait, done))?;

    // Cookies are kept per vuser. A script that plays a new visitor in every iteration
    // starts over with this.
    let clear = lua.create_function(move |_, ()| {
        cookies.clear();
        Ok(())
    })?;
    g.get::<Table>("http")?.set("clear_cookies", clear)?;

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

    install_json(lua)?;
    Ok(iterate)
}

/// Request name used in reports when the script does not give one: method + URL without query.
fn default_name(method: &str, url: &str) -> String {
    let base = url.split(['?', '#']).next().unwrap_or(url);
    format!("{method} {base}")
}

/// Converts an entry of the options table, naming it if it has the wrong type.
fn option<T: mlua::FromLua>(lua: &Lua, key: &str, v: Value) -> mlua::Result<Option<T>> {
    if v.is_nil() {
        return Ok(None);
    }
    T::from_lua(v, lua)
        .map(Some)
        .map_err(|e| mlua::Error::runtime(format!("http option `{key}`: {e}")))
}

struct HttpOptions {
    name: Option<String>,
    timeout: Option<f64>,
    discard_body: bool,
    headers: Option<Table>,
}

impl HttpRequest {
    fn new(
        method: String,
        url: String,
        body: Option<mlua::LuaString>,
        opts: HttpOptions,
        default_timeout: Duration,
    ) -> mlua::Result<Self> {
        let verb = parse_method(&method)
            .ok_or_else(|| mlua::Error::runtime(format!("invalid HTTP method `{method}`")))?;
        let mut headers: Vec<(String, String)> = Vec::new();
        if let Some(h) = opts.headers {
            for p in h.pairs::<String, String>() {
                headers.push(p?);
            }
        }
        Ok(Self {
            verb,
            name: opts.name.unwrap_or_else(|| default_name(&method, &url)),
            headers,
            body: body.map(|b| Bytes::from(b.as_bytes().to_vec())),
            timeout: match opts.timeout {
                Some(t) if t.is_finite() && t > 0.0 => {
                    Duration::from_secs_f64(t.min(MAX_WAIT_SECS))
                }
                _ => default_timeout,
            },
            discard_body: opts.discard_body,
            method,
            url,
        })
    }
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
    vuser: &'a Vuser,
    req: &'a HttpRequest,
}

impl Drop for CutOff<'_> {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        let (vuser, req, waited) = (self.vuser, self.req, self.start.elapsed());
        let sh = &*vuser.shared;
        let split = vuser.http.marks.take(self.start, waited, None);
        if sh.graceful_stop.is_zero() || waited < sh.graceful_stop {
            sh.recorder.unfinished(vuser.id);
            return;
        }
        sh.recorder
            .error_sample(&req.name, NO_RESPONSE, || ErrorSample {
                detail: format!(
                    "still waiting after {:.1} s when the test ended",
                    waited.as_secs_f64()
                ),
                ..vuser.sample(req, 0, NO_RESPONSE, waited)
            });
        sh.recorder.request(
            vuser.id,
            Sample {
                name: &req.name,
                latency_us: waited.as_micros() as u64,
                ttfb_us: None,
                split,
                status: 0,
                bytes: 0,
                error: Some(NO_RESPONSE),
            },
        );
    }
}

impl Vuser {
    fn take_wait(&self) -> Option<Wait> {
        let mut w = self.waiting.lock().unwrap_or_else(|p| p.into_inner());
        w.take()
    }

    fn wait_for(&self, w: Wait) {
        *self.waiting.lock().unwrap_or_else(|p| p.into_inner()) = Some(w);
    }

    async fn send(&self, req: &HttpRequest) -> (Timing, Result<Reply, Failure>) {
        let call = Call {
            method: req.verb.clone(),
            url: &req.url,
            headers: &req.headers,
            body: req.body.clone(),
            timeout: req.timeout,
        };
        let mut cut_off = CutOff {
            armed: true,
            start: Instant::now(),
            vuser: self,
            req,
        };
        let out = self.shared.client.send(&self.http, call).await;
        cut_off.armed = false;
        out
    }

    /// Everything an error sample needs except what the response adds.
    fn sample(
        &self,
        req: &HttpRequest,
        status: u16,
        error: &str,
        duration: Duration,
    ) -> ErrorSample {
        let senv = &self.shared.senv;
        ErrorSample {
            at_unix_ms: now_unix_ms(),
            vu: self.id,
            name: req.name.clone(),
            method: req.method.to_ascii_uppercase(),
            url: senv.mask(&req.url),
            status,
            error: error.to_string(),
            duration_ms: duration.as_secs_f64() * 1000.0,
            request_headers: mask_headers(senv, &req.headers),
            request_body: req
                .body
                .as_deref()
                .map(|b| clip_body(senv, b))
                .unwrap_or_default(),
            request_bytes: req.body.as_ref().map_or(0, |b| b.len() as u64),
            ..Default::default()
        }
    }

    /// Records the outcome and prepares the result for the script.
    fn finish<'a>(
        &self,
        lua: &Lua,
        req: &HttpRequest,
        time: Timing,
        outcome: &'a Result<Reply, Failure>,
    ) -> mlua::Result<HttpResult<'a>> {
        let sh = &*self.shared;
        let latency_us = time.total.as_micros() as u64;
        let ttfb_us = time.first_byte.map(|t| t.as_micros() as u64);
        let duration_ms = time.total.as_secs_f64() * 1000.0;
        let split = (self.http.marks).take(time.start, time.total, time.first_byte);

        match outcome {
            Ok(reply) => {
                let (status, body) = (reply.status, reply.body());
                let error = (status >= 400).then(|| format!("HTTP {status}"));
                if let Some(error) = &error {
                    sh.recorder.error_sample(&req.name, error, || ErrorSample {
                        response_headers: mask_headers(&sh.senv, &header_pairs(reply)),
                        response_body: clip_body(&sh.senv, body),
                        response_bytes: body.len() as u64,
                        ..self.sample(req, status, error, time.total)
                    });
                }
                sh.recorder.request(
                    self.id,
                    Sample {
                        name: &req.name,
                        latency_us,
                        ttfb_us,
                        split,
                        status,
                        bytes: body.len() as u64,
                        error: error.as_deref(),
                    },
                );
                let headers = lua.create_table_from(
                    reply
                        .headers()
                        .map(|(k, v)| (k, String::from_utf8_lossy(v))),
                )?;
                let text = (!req.discard_body).then(|| BStr::new(body));
                Ok((duration_ms, status, headers, text, body.len(), None))
            }
            Err(e) => {
                sh.recorder.error_sample(&req.name, e.kind, || ErrorSample {
                    detail: sh.senv.mask(&e.detail),
                    ..self.sample(req, 0, e.kind, time.total)
                });
                sh.recorder.request(
                    self.id,
                    Sample {
                        name: &req.name,
                        latency_us,
                        ttfb_us,
                        split,
                        status: 0,
                        bytes: 0,
                        error: Some(e.kind),
                    },
                );
                let error = format!("{}: {}", e.kind, e.detail);
                let body = Some(BStr::new(""));
                Ok((duration_ms, 0, lua.create_table()?, body, 0, Some(error)))
            }
        }
    }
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
