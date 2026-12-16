//! Runs a test: starts vusers on schedule, collects statistics every second, and
//! guarantees the test ends. Stopping happens in two steps:
//! 1. When the duration is over (or the user interrupts), vusers stop starting new
//!    iterations and in-flight iterations may finish within `graceful_stop`.
//! 2. After that window, every vuser task is aborted and running Lua code is
//!    interrupted, so a stuck request or script can never keep the test alive.

use crate::options::Options;
use crate::script::{error_key, new_vm, Shared};
use crate::stats::{Interval, LatencySummary, Recorder};
use anyhow::Result;
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::task::JoinSet;
use tokio_util::sync::CancellationToken;

pub struct RunConfig {
    pub source: String,
    pub chunk_name: String,
    pub options: Options,
}

/// Live progress, emitted once per second.
#[derive(Serialize, Clone, Debug)]
pub struct Tick {
    pub elapsed_secs: f64,
    pub active_vusers: u64,
    pub target_vusers: u64,
    pub requests: u64,
    pub errors: u64,
    pub rps: f64,
    pub p50_ms: f64,
    pub p95_ms: f64,
    pub p99_ms: f64,
    pub failed_checks: u64,
    /// Script errors seen for the first time in this interval.
    pub new_script_errors: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct CheckSummary {
    pub passes: u64,
    pub fails: u64,
}

#[derive(Serialize, Clone, Debug)]
pub struct Report {
    pub options: Options,
    pub started_at_unix_ms: u128,
    pub duration_secs: f64,
    /// Why the test ended: "duration", "iterations", "interrupted", or "init_failed"
    /// (vusers kept failing to start, e.g. a wrong password in `init`).
    pub end_reason: String,
    /// True if some iterations had to be cut off after the graceful-stop window.
    pub hard_stopped: bool,
    pub iterations: u64,
    pub rps: f64,
    pub total: LatencySummary,
    pub requests: BTreeMap<String, LatencySummary>,
    pub checks: BTreeMap<String, CheckSummary>,
    pub script_errors: BTreeMap<String, u64>,
    pub timeline: Vec<Tick>,
}

/// Runs the test to completion. `interrupt` ends it early (e.g. on Ctrl-C).
pub async fn run(
    cfg: RunConfig,
    interrupt: CancellationToken,
    mut on_tick: impl FnMut(&Tick) + Send,
) -> Result<Report> {
    run_with_intervals(cfg, interrupt, move |t, _| on_tick(t)).await
}

/// Like [`run`], but also hands over the raw statistics of each one-second interval
/// (HDR histograms included). Agents forward these to the controller, which merges them
/// so that distributed percentiles stay exact.
pub async fn run_with_intervals(
    cfg: RunConfig,
    interrupt: CancellationToken,
    mut on_tick: impl FnMut(&Tick, &Interval) + Send,
) -> Result<Report> {
    let opts = cfg.options.clone();
    opts.validate()?;
    let workers = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);
    let recorder = Arc::new(Recorder::new(workers * 8));
    let shared = Arc::new(Shared::new(recorder.clone(), &opts)?);
    let source: Arc<str> = cfg.source.into();
    let chunk: Arc<str> = cfg.chunk_name.into();

    // Fail fast on a broken script before any load is generated.
    drop(new_vm(&source, &chunk, shared.clone(), 0)?);

    let started_at_unix_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let start = Instant::now();
    let stop = CancellationToken::new();
    let active = Arc::new(AtomicU64::new(0));
    let finished = Arc::new(AtomicU64::new(0));
    let all_done = Arc::new(tokio::sync::Notify::new());
    let total_vusers = opts.vusers;
    let init_gate = Arc::new(InitGate::new(total_vusers));

    let mut vusers = JoinSet::new();
    for i in 0..opts.vusers {
        let offset = if opts.vusers > 1 {
            opts.ramp_up.mul_f64(i as f64 / opts.vusers as f64)
        } else {
            Duration::ZERO
        };
        let (shared, source, chunk, stop) =
            (shared.clone(), source.clone(), chunk.clone(), stop.clone());
        let (active, finished, all_done) = (active.clone(), finished.clone(), all_done.clone());
        let init_gate = init_gate.clone();
        let mark_finished = move || {
            if finished.fetch_add(1, Ordering::Relaxed) + 1 == total_vusers {
                all_done.notify_one();
            }
        };
        let iterations = opts.iterations;
        let vu_id = i + 1;
        vusers.spawn(async move {
            tokio::select! {
                _ = tokio::time::sleep(offset) => {}
                _ = stop.cancelled() => { mark_finished(); return; }
            }
            active.fetch_add(1, Ordering::Relaxed);
            vuser_loop(
                vu_id, &shared, &source, &chunk, &stop, &init_gate, iterations,
            )
            .await;
            active.fetch_sub(1, Ordering::Relaxed);
            mark_finished();
        });
    }

    // Collector: one tick per second.
    let mut total = Interval::default();
    let mut timeline = Vec::new();
    let mut seen_errors: HashSet<String> = HashSet::new();
    let mut ticker = tokio::time::interval_at(
        tokio::time::Instant::now() + Duration::from_secs(1),
        Duration::from_secs(1),
    );
    let mut last_tick = Instant::now();
    let mut collect = |total: &mut Interval, timeline: &mut Vec<Tick>, last_tick: &mut Instant| {
        let iv = recorder.drain();
        let secs = last_tick.elapsed().as_secs_f64().max(1e-3);
        *last_tick = Instant::now();
        let t = iv.total();
        let s = LatencySummary::from(&t);
        let new_script_errors = iv
            .script_errors
            .keys()
            .filter(|k| seen_errors.insert((*k).clone()))
            .cloned()
            .collect();
        let tick = Tick {
            elapsed_secs: start.elapsed().as_secs_f64(),
            active_vusers: active.load(Ordering::Relaxed),
            target_vusers: opts.vusers,
            requests: t.count,
            errors: t.errors,
            rps: t.count as f64 / secs,
            p50_ms: s.p50_ms,
            p95_ms: s.p95_ms,
            p99_ms: s.p99_ms,
            failed_checks: iv.checks.values().map(|c| c.1).sum(),
            new_script_errors,
        };
        total.merge(&iv);
        timeline.push(tick.clone());
        (tick, iv)
    };

    // Watchdog on a plain OS thread: it does not depend on the async runtime, so it still
    // fires if a CPU-bound script keeps runtime workers busy. Once the graceful-stop window
    // after the end of the test has passed, it sets the hard-stop flag, which interrupts
    // running Lua code.
    let watchdog_done = Arc::new(std::sync::atomic::AtomicBool::new(false));
    {
        let (shared, interrupt, done) = (shared.clone(), interrupt.clone(), watchdog_done.clone());
        let (duration, grace) = (opts.duration, opts.graceful_stop + Duration::from_secs(1));
        let stop = stop.clone();
        std::thread::Builder::new()
            .name("sgrinder-watchdog".into())
            .spawn(move || {
                let mut stop_seen: Option<Instant> = None;
                while !done.load(Ordering::Relaxed) {
                    std::thread::sleep(Duration::from_millis(100));
                    let ended = (!duration.is_zero() && start.elapsed() >= duration)
                        || interrupt.is_cancelled()
                        || stop.is_cancelled();
                    if ended {
                        let since = *stop_seen.get_or_insert_with(Instant::now);
                        if since.elapsed() >= grace {
                            shared.hard_stop.store(true, Ordering::Relaxed);
                        }
                    }
                }
            })?;
    }

    let deadline = tokio::time::sleep(if opts.duration.is_zero() {
        Duration::from_secs(u64::MAX / 4)
    } else {
        opts.duration
    });
    tokio::pin!(deadline);
    let end_reason = loop {
        tokio::select! {
            _ = &mut deadline => break "duration",
            _ = interrupt.cancelled() => break "interrupted",
            _ = all_done.notified() => break "iterations",
            _ = init_gate.abort.cancelled() => break "init_failed",
            _ = ticker.tick() => {
                let (tick, iv) = collect(&mut total, &mut timeline, &mut last_tick);
                on_tick(&tick, &iv);
            }
        }
    };
    // When every vuser fails in `init`, they all finish too, so `all_done` can win the
    // race above. The init failure is the real reason the test ended.
    let end_reason = if end_reason != "interrupted" && init_gate.abort.is_cancelled() {
        "init_failed"
    } else {
        end_reason
    };

    // Step 1: graceful stop.
    stop.cancel();
    let graceful = tokio::time::timeout(opts.graceful_stop, async {
        while vusers.join_next().await.is_some() {}
    })
    .await;
    let hard_stopped = graceful.is_err();
    if hard_stopped {
        // Step 2: hard stop. Interrupt Lua code and drop every in-flight future.
        shared.hard_stop.store(true, Ordering::Relaxed);
        vusers.abort_all();
        let _ = tokio::time::timeout(Duration::from_secs(2), async {
            while vusers.join_next().await.is_some() {}
        })
        .await;
        // Anything still running is detached; it can no longer record into this report.
        vusers.detach_all();
    }
    watchdog_done.store(true, Ordering::Relaxed);
    let hard_stopped = hard_stopped || shared.hard_stop.load(Ordering::Relaxed);
    let (tick, iv) = collect(&mut total, &mut timeline, &mut last_tick);
    on_tick(&tick, &iv);

    let duration_secs = start.elapsed().as_secs_f64();
    let t = total.total();
    Ok(Report {
        options: opts,
        started_at_unix_ms,
        duration_secs,
        end_reason: end_reason.to_string(),
        hard_stopped,
        iterations: total.iterations,
        rps: t.count as f64 / duration_secs.max(1e-3),
        total: LatencySummary::from(&t),
        requests: total
            .requests
            .iter()
            .map(|(k, m)| (k.clone(), LatencySummary::from(m)))
            .collect(),
        checks: total
            .checks
            .iter()
            .map(|(k, (p, f))| {
                (
                    k.clone(),
                    CheckSummary {
                        passes: *p,
                        fails: *f,
                    },
                )
            })
            .collect(),
        script_errors: total.script_errors.clone(),
        timeline,
    })
}

async fn vuser_loop(
    vu_id: u64,
    shared: &Arc<Shared>,
    source: &str,
    chunk: &str,
    stop: &CancellationToken,
    init_gate: &InitGate,
    iterations: Option<u64>,
) {
    let rec = &shared.recorder;
    let vm = match new_vm(source, chunk, shared.clone(), vu_id) {
        Ok(vm) => vm,
        Err(e) => {
            rec.script_error(
                vu_id,
                &format!(
                    "vuser failed to start: {}",
                    e.to_string().lines().next().unwrap_or("")
                ),
            );
            init_gate.failed();
            return;
        }
    };
    if let Some(init) = &vm.init {
        if let Err(e) = init.call_async::<()>(vm.vu.clone()).await {
            rec.script_error(vu_id, &format!("init: {}", error_key(&e)));
            init_gate.failed();
            return;
        }
    }
    init_gate.succeeded();
    let mut it: u64 = 0;
    while !stop.is_cancelled() {
        if iterations.is_some_and(|n| it >= n) {
            break;
        }
        it += 1;
        let _ = vm.vu.set("iteration", it);
        match vm.run.call_async::<()>(vm.vu.clone()).await {
            Ok(()) => rec.iteration(vu_id),
            Err(e) => {
                if shared.hard_stop.load(Ordering::Relaxed) {
                    break;
                }
                rec.iteration(vu_id);
                rec.script_error(vu_id, &error_key(&e));
                // Keep a script that fails instantly from starving other tasks.
                tokio::task::yield_now().await;
            }
        }
    }
}

/// Ends the test early when vusers keep failing to start. Without this, a wrong
/// password in `init` would leave every vuser idle and the test would run to the end
/// and report zero requests as if nothing were wrong.
///
/// The test is aborted when, before any vuser has started successfully, the first
/// `min(vusers, 5)` vusers have all failed, or when every vuser has failed.
struct InitGate {
    ok: AtomicU64,
    failed: AtomicU64,
    total: u64,
    abort: CancellationToken,
}

impl InitGate {
    const FAIL_FAST_AFTER: u64 = 5;

    fn new(total: u64) -> Self {
        Self {
            ok: AtomicU64::new(0),
            failed: AtomicU64::new(0),
            total,
            abort: CancellationToken::new(),
        }
    }

    fn succeeded(&self) {
        self.ok.fetch_add(1, Ordering::SeqCst);
    }

    fn failed(&self) {
        let failed = self.failed.fetch_add(1, Ordering::SeqCst) + 1;
        let none_ok = self.ok.load(Ordering::SeqCst) == 0;
        if failed >= self.total || (none_ok && failed >= self.total.min(Self::FAIL_FAST_AFTER)) {
            self.abort.cancel();
        }
    }
}

/// Re-exported so callers do not need a direct tokio-util dependency.
pub use tokio_util::sync::CancellationToken as CancelToken;
