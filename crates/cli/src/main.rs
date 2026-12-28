// glibc malloc was ~13% of CPU per request and scales poorly with many threads;
// mimalloc gave +15% throughput on one core and -33% CPU at 10k vusers.
#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

mod goals;
mod start;
mod tui;

use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use sgrinder_engine::phases::PhaseReport;
use sgrinder_engine::runner::CancelToken as CancellationToken;
use sgrinder_engine::script::{read_options, NO_RESPONSE};
use sgrinder_engine::{parse_duration, run, Report, RunConfig, Tick};
use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Parser)]
#[command(name = "sgrinder", version, about = "Fast, reliable load testing")]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Start everything on this machine: web UI, controller and one agent.
    Start(start::StartArgs),
    /// Run a Lua test script.
    Run(RunArgs),
    /// Choose, run and watch a test on a screen in the terminal.
    Tui(tui::TuiArgs),
    /// Check a script for errors without generating load.
    Check { script: PathBuf },
    /// Start a small HTTP server to test against (query: delay_ms, status, size).
    Target {
        #[arg(long, default_value = "127.0.0.1:8080")]
        listen: SocketAddr,
    },
    /// Run the controller: web UI, control API, and the endpoint agents connect to.
    Serve {
        #[arg(long, env = "SGRINDER_LISTEN", default_value = "127.0.0.1:7777")]
        listen: SocketAddr,
        /// Built web UI to serve (default: the `web` folder next to this program, if any).
        #[arg(long, env = "SGRINDER_WEB_DIR")]
        web_dir: Option<PathBuf>,
        /// Directory for scripts and test results. Without it nothing survives a restart.
        #[arg(long, env = "SGRINDER_DATA_DIR")]
        data_dir: Option<PathBuf>,
        /// New agents must be approved in the UI before they receive tests.
        #[arg(long, env = "SGRINDER_REQUIRE_APPROVAL")]
        require_approval: bool,
        /// Key that lets an agent join without approval (default: the key file).
        #[arg(long = "agent-key", env = "SGRINDER_AGENT_KEY", hide_env_values = true)]
        key: Option<String>,
        /// Where the agent key is kept, created if missing (default: agent.key in --data-dir).
        #[arg(long = "agent-key-file", env = "SGRINDER_AGENT_KEY_FILE")]
        key_file: Option<PathBuf>,
        /// Host name the web UI may be opened with, e.g. behind a reverse proxy (repeatable).
        #[arg(
            long = "allowed-host",
            env = "SGRINDER_ALLOWED_HOSTS",
            value_delimiter = ','
        )]
        allowed_hosts: Vec<String>,
    },
    /// Run an agent that generates load for a controller.
    Agent {
        /// Controller URL, e.g. http://controller:7777
        #[arg(
            long,
            env = "SGRINDER_CONTROLLER",
            default_value = "http://127.0.0.1:7777"
        )]
        controller: String,
        /// Agent name shown in the UI (default: host name).
        #[arg(long, env = "SGRINDER_AGENT_NAME")]
        name: Option<String>,
        /// Region label used to pick agents for a test.
        #[arg(long, env = "SGRINDER_REGION", default_value = "default")]
        region: String,
        /// Refuse nearby-server discovery requests from the controller.
        #[arg(long, env = "SGRINDER_NO_DISCOVERY")]
        no_discovery: bool,
        /// The controller's agent key. Without it, approve the agent in the web UI.
        #[arg(long, env = "SGRINDER_AGENT_KEY", hide_env_values = true)]
        key: Option<String>,
        /// File to read the agent key from.
        #[arg(long, env = "SGRINDER_AGENT_KEY_FILE")]
        key_file: Option<PathBuf>,
    },
}

#[derive(clap::Args)]
struct RunArgs {
    script: PathBuf,
    /// Number of virtual users (overrides the script's options).
    #[arg(short = 'u', long)]
    vusers: Option<u64>,
    /// Test duration, e.g. 30s, 5m.
    #[arg(short, long, value_parser = parse_duration)]
    duration: Option<Duration>,
    /// Start vusers gradually over this period.
    #[arg(long, value_parser = parse_duration)]
    ramp_up: Option<Duration>,
    /// Iterations per vuser.
    #[arg(short, long)]
    iterations: Option<u64>,
    /// Time allowed for in-flight iterations to finish when the test ends.
    #[arg(long, value_parser = parse_duration)]
    graceful_stop: Option<Duration>,
    /// Default request timeout.
    #[arg(long, value_parser = parse_duration)]
    timeout: Option<Duration>,
    /// Skip TLS certificate verification.
    #[arg(long)]
    insecure: bool,
    /// Arrival-rate model: start this many iterations per second (vusers = pool size).
    #[arg(long)]
    rate: Option<f64>,
    /// Script variable readable as env.NAME (repeatable): -e BASE_URL=http://host
    #[arg(short = 'e', long = "env", value_name = "NAME=VALUE")]
    env: Vec<String>,
    /// Goal: highest error rate in percent. A missed goal ends with exit code 99.
    #[arg(long, value_name = "PERCENT", default_value_t = 1.0)]
    max_error_rate: f64,
    /// Goal: highest p95 response time, e.g. 300ms.
    #[arg(long, value_name = "TIME", value_parser = parse_duration)]
    max_p95: Option<Duration>,
    /// Goal: highest p99 response time, e.g. 1s.
    #[arg(long, value_name = "TIME", value_parser = parse_duration)]
    max_p99: Option<Duration>,
    /// Goal: lowest average number of requests per second.
    #[arg(long, value_name = "RPS")]
    min_rps: Option<f64>,
    /// Write the full report (summary and per-second timeline) as JSON.
    #[arg(short, long)]
    out: Option<PathBuf>,
    /// Do not print per-second progress.
    #[arg(short, long)]
    quiet: bool,
}

/// Windows wakes timers only about every 15.6 ms unless a program asks for more, which
/// would stretch every short `sleep()` and delay in a test. Windows undoes this when the
/// process ends.
#[cfg(windows)]
fn use_fine_timers() {
    #[link(name = "winmm")]
    extern "system" {
        fn timeBeginPeriod(period_ms: u32) -> u32;
    }
    // SAFETY: takes a plain number and touches no memory of ours. If it fails, timers
    // simply stay coarse.
    unsafe { timeBeginPeriod(1) };
}

fn main() {
    let cli = Cli::parse();
    #[cfg(windows)]
    use_fine_timers();
    // Every vuser keeps connections of its own, and the usual default allows only 1,024.
    let _ = rlimit::increase_nofile_limit(u64::MAX);
    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("tokio runtime");
    let code = match rt.block_on(real_main(cli)) {
        Ok(code) => code,
        Err(e) => {
            eprintln!("error: {e:#}");
            1
        }
    };
    // Exit right away: nothing left behind (e.g. a cut-off request) may delay the exit.
    std::process::exit(code);
}

async fn real_main(cli: Cli) -> Result<i32> {
    match cli.cmd {
        Cmd::Target { listen } => {
            let srv = sgrinder_engine::target::start(listen).await?;
            eprintln!("target server listening on {}", srv.url());
            eprintln!("try: {}/?delay_ms=50&status=200&size=1024", srv.url());
            tokio::signal::ctrl_c().await?;
            Ok(0)
        }
        Cmd::Check { script } => {
            let (source, name) = load(&script)?;
            let opts = read_options(&source, &name)?;
            opts.validate()?;
            println!(
                "{} is valid: {} vusers, duration {}",
                script.display(),
                opts.vusers,
                humantime::format_duration(opts.duration)
            );
            Ok(0)
        }
        Cmd::Run(a) => cmd_run(a).await,
        Cmd::Tui(a) => tui::tui(a).await,
        Cmd::Start(a) => start::start(a).await,
        Cmd::Serve {
            listen,
            web_dir,
            data_dir,
            require_approval,
            key,
            key_file,
            allowed_hosts,
        } => {
            sgrinder_controller::server::serve(sgrinder_controller::server::ServeConfig {
                listen,
                web_dir: web_dir.or_else(bundled_web_dir),
                data_dir,
                require_approval,
                agent_key: key,
                agent_key_file: key_file,
                allowed_hosts,
                ..Default::default()
            })
            .await?;
            Ok(0)
        }
        Cmd::Agent {
            controller,
            name,
            region,
            no_discovery,
            key,
            key_file,
        } => {
            let name = name.unwrap_or_else(sgrinder_controller::agent::default_name);
            let agent =
                sgrinder_controller::agent::run_agent(sgrinder_controller::agent::AgentConfig {
                    controller,
                    name,
                    region,
                    allow_discovery: !no_discovery,
                    key,
                    key_file,
                });
            tokio::select! {
                r = agent => r?,
                _ = sgrinder_controller::shutdown_signal() => {}
            }
            Ok(0)
        }
    }
}

/// Release archives ship the web UI in `web/` beside the program.
fn bundled_web_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    // The program may be started through a link, such as ~/.local/bin/sgrinder.
    let real = exe.canonicalize().ok();
    [Some(exe), real]
        .into_iter()
        .flatten()
        .filter_map(|p| Some(p.parent()?.join("web")))
        .find(|dir| dir.join("index.html").is_file())
}

fn load(path: &PathBuf) -> Result<(String, String)> {
    let source =
        std::fs::read_to_string(path).with_context(|| format!("cannot read {}", path.display()))?;
    let name = format!("@{}", path.display());
    Ok((source, name))
}

fn parse_env(pairs: &[String]) -> Result<BTreeMap<String, String>> {
    pairs
        .iter()
        .map(|kv| {
            let (k, v) = kv
                .split_once('=')
                .with_context(|| format!("--env expects NAME=VALUE, got `{kv}`"))?;
            Ok((k.to_string(), v.to_string()))
        })
        .collect()
}

fn print_goals(results: &[goals::GoalResult]) {
    println!("\ngoals:");
    for g in results {
        println!("  {}", g.line());
    }
}

/// Writes the full report as JSON, with the result of each goal.
fn write_report(path: &Path, report: &Report, goals: &[goals::GoalResult]) -> Result<()> {
    let mut json = serde_json::to_value(report)?;
    json["passed"] = goals.iter().all(|g| g.ok).into();
    json["goals"] = serde_json::to_value(goals)?;
    std::fs::write(path, serde_json::to_vec_pretty(&json)?)
        .with_context(|| format!("cannot write {}", path.display()))
}

async fn cmd_run(a: RunArgs) -> Result<i32> {
    let (source, name) = load(&a.script)?;
    let mut o = read_options(&source, &name)?;
    if let Some(v) = a.vusers {
        o.vusers = v;
    }
    if let Some(v) = a.duration {
        o.duration = v;
    }
    if let Some(v) = a.ramp_up {
        o.ramp_up = v;
    }
    if let Some(v) = a.iterations {
        o.iterations = Some(v);
        if a.duration.is_none() {
            o.duration = Duration::ZERO;
        }
    }
    if let Some(v) = a.graceful_stop {
        o.graceful_stop = v;
    }
    if let Some(v) = a.timeout {
        o.timeout = v;
    }
    if a.insecure {
        o.insecure = true;
    }
    if let Some(r) = a.rate {
        o.rate = Some(r);
    }
    o.validate()?;
    let goals = goals::Goals {
        max_error_rate_pct: a.max_error_rate,
        max_p95_ms: a.max_p95.map(|d| d.as_secs_f64() * 1000.0),
        max_p99_ms: a.max_p99.map(|d| d.as_secs_f64() * 1000.0),
        min_rps: a.min_rps,
    };
    goals.validate()?;
    let env = parse_env(&a.env)?;

    eprintln!(
        "sgrinder {} | {} | {} vusers | duration {}{}{}",
        env!("CARGO_PKG_VERSION"),
        a.script.display(),
        o.vusers,
        if o.duration.is_zero() {
            "-".into()
        } else {
            humantime::format_duration(o.duration).to_string()
        },
        if o.ramp_up.is_zero() {
            String::new()
        } else {
            format!(" | ramp-up {}", humantime::format_duration(o.ramp_up))
        },
        o.iterations
            .map(|n| format!(" | {n} iterations/vuser"))
            .unwrap_or_default()
            + &o.rate.map(|r| format!(" | rate {r}/s")).unwrap_or_default(),
    );

    let interrupt = CancellationToken::new();
    let it = interrupt.clone();
    tokio::spawn(async move {
        if tokio::signal::ctrl_c().await.is_ok() {
            eprintln!("\nstopping... (press Ctrl-C again to quit immediately)");
            it.cancel();
            if tokio::signal::ctrl_c().await.is_ok() {
                std::process::exit(130);
            }
        }
    });

    let quiet = a.quiet;
    let report = run(
        RunConfig {
            source,
            chunk_name: name,
            options: o,
            script_env: sgrinder_engine::script::ScriptEnv {
                env,
                base_dir: a.script.parent().map(|p| p.to_path_buf()),
                partition: (0, 1),
                ..Default::default()
            },
            vu_id_offset: 0,
        },
        interrupt,
        move |t: &Tick| {
            for e in &t.new_script_errors {
                eprintln!("  script error: {e}");
            }
            if !quiet {
                eprintln!("{}", progress_line(t));
            }
        },
    )
    .await?;

    print_report(&report);
    let results = goals.judge(&report);
    let passed = results.iter().all(|g| g.ok);
    print_goals(&results);
    if let Some(path) = a.out {
        write_report(&path, &report, &results)?;
        eprintln!("report written to {}", path.display());
    }
    if report.end_reason == "init_failed" {
        eprintln!(
            "error: test aborted because vusers failed to start (see script errors above; \
             a failing login in init() is the usual cause)"
        );
        return Ok(1);
    }
    if !passed {
        eprintln!("error: a goal was missed");
        return Ok(goals::EXIT_GOAL_MISSED);
    }
    Ok(0)
}

fn progress_line(t: &Tick) -> String {
    let err_pct = if t.requests > 0 {
        t.errors as f64 * 100.0 / t.requests as f64
    } else {
        0.0
    };
    format!(
        "[{:>6.1}s] vusers {:>6}/{:<6} rps {:>10} err {:>6} ({:>5.2}%)  p50 {:>8}  p95 {:>8}  p99 {:>8}{}",
        t.elapsed_secs,
        t.active_vusers,
        t.target_vusers,
        group(t.rps.round() as u64),
        t.errors,
        err_pct,
        ms(t.p50_ms),
        ms(t.p95_ms),
        ms(t.p99_ms),
        if t.failed_checks > 0 { format!("  failed checks {}", t.failed_checks) } else { String::new() }
    )
}

fn ms(v: f64) -> String {
    if v >= 1000.0 {
        format!("{:.2}s", v / 1000.0)
    } else {
        format!("{v:.2}ms")
    }
}

fn group(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

fn print_phases(p: &PhaseReport) {
    println!();
    println!(
        "{:<40} {:>10} {:>9} {:>9} {:>9} {:>9}",
        "where the time went", "requests", "mean", "p50", "p99", "max"
    );
    for x in p.phases.iter().filter(|x| x.count > 0) {
        let name = match x.phase.as_str() {
            "dns" => "DNS lookup",
            "tcp" => "TCP connect",
            "tls" => "TLS handshake",
            "wait" => "waiting for the server",
            "receive" => "receiving the body",
            other => other,
        };
        println!(
            "  {:<38} {:>10} {:>9} {:>9} {:>9} {:>9}",
            name,
            group(x.count),
            ms(x.mean_ms),
            ms(x.p50_ms),
            ms(x.p99_ms),
            ms(x.max_ms)
        );
    }
    println!(
        "{} of {} requests opened a connection, the others reused one",
        group(p.connects),
        group(p.all.requests)
    );
}

fn print_report(r: &Report) {
    let t = &r.total;
    println!();
    println!("== sgrinder report ==");
    println!(
        "ended by {}{} after {:.1}s, {} iterations",
        r.end_reason,
        if r.hard_stopped {
            " (in-flight iterations were cut off after graceful stop)"
        } else {
            ""
        },
        r.duration_secs,
        group(r.iterations)
    );
    let err_pct = if t.count > 0 {
        t.errors as f64 * 100.0 / t.count as f64
    } else {
        0.0
    };
    println!(
        "requests {}  rps {:.1}  errors {} ({:.2}%)  received {}",
        group(t.count),
        r.rps,
        group(t.errors),
        err_pct,
        bytes(t.bytes)
    );
    if t.mttfb_ms > 0.0 {
        println!("time to first byte {} on average", ms(t.mttfb_ms));
    }
    if let Some(n) = t.error_kinds.get(NO_RESPONSE) {
        println!(
            "{} requests got no response before the test ended (counted as errors)",
            group(*n)
        );
    }
    if r.unfinished_requests > 0 {
        println!(
            "{} requests were still in progress when the test was cut off (not counted)",
            group(r.unfinished_requests)
        );
    }
    println!();
    println!(
        "{:<40} {:>10} {:>8} {:>9} {:>9} {:>9} {:>9} {:>9} {:>9}",
        "name", "count", "err%", "mean", "p50", "p90", "p95", "p99", "max"
    );
    let mut rows: Vec<_> = r.requests.iter().collect();
    rows.sort_by_key(|r| std::cmp::Reverse(r.1.count));
    for (name, s) in rows
        .iter()
        .map(|(n, s)| (n.as_str(), *s))
        .chain(std::iter::once(("TOTAL", t)))
    {
        let e = if s.count > 0 {
            s.errors as f64 * 100.0 / s.count as f64
        } else {
            0.0
        };
        let name: String = if name.chars().count() > 40 {
            name.chars().take(39).collect::<String>() + "…"
        } else {
            name.to_string()
        };
        println!(
            "{:<40} {:>10} {:>7.2}% {:>9} {:>9} {:>9} {:>9} {:>9} {:>9}",
            name,
            group(s.count),
            e,
            ms(s.mean_ms),
            ms(s.p50_ms),
            ms(s.p90_ms),
            ms(s.p95_ms),
            ms(s.p99_ms),
            ms(s.max_ms)
        );
    }
    if let Some(p) = &t.phases {
        print_phases(p);
    }
    if !t.error_kinds.is_empty() {
        println!();
        println!("errors:");
        for (k, v) in &t.error_kinds {
            println!("  {:<38} {:>10}", k, group(*v));
        }
    }
    if !r.checks.is_empty() {
        println!();
        println!("checks:");
        for (k, c) in &r.checks {
            let total = c.passes + c.fails;
            let pct = if total > 0 {
                c.passes as f64 * 100.0 / total as f64
            } else {
                0.0
            };
            println!(
                "  {} {:<36} {:>6.2}% ({} / {})",
                if c.fails == 0 { "✓" } else { "✗" },
                k,
                pct,
                group(c.passes),
                group(total)
            );
        }
    }
    if !r.script_errors.is_empty() {
        println!();
        println!("script errors:");
        for (k, v) in &r.script_errors {
            println!("  {:>8}x  {}", group(*v), k);
        }
    }
    if r.dropped_iterations > 0 {
        println!();
        println!(
            "dropped iterations: {} (every vuser in the pool was busy; raise vusers or lower rate)",
            group(r.dropped_iterations)
        );
    }
    if !r.error_samples.is_empty() {
        println!();
        println!("failed request samples (first of each kind, full list in --out JSON):");
        let mut seen = std::collections::HashSet::new();
        for e in &r.error_samples {
            if !seen.insert((e.name.as_str(), e.error.as_str())) {
                continue;
            }
            let body: String = e
                .response_body
                .chars()
                .take(160)
                .collect::<String>()
                .replace('\n', " ");
            println!(
                "  [{}] {} {} -> {}",
                e.error,
                e.method,
                e.url,
                if body.is_empty() {
                    e.detail.clone()
                } else {
                    body
                }
            );
        }
    }
}

fn bytes(b: u64) -> String {
    let f = b as f64;
    if f >= 1e9 {
        format!("{:.2} GB", f / 1e9)
    } else if f >= 1e6 {
        format!("{:.2} MB", f / 1e6)
    } else if f >= 1e3 {
        format!("{:.1} KB", f / 1e3)
    } else {
        format!("{b} B")
    }
}
