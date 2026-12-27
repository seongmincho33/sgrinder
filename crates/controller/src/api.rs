//! Control API types. They mirror `web/src/shared/api/types.ts` field by field.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TestStatus {
    /// Saved but never started: waits for `POST /api/tests/{id}/start`.
    Ready,
    Scheduled,
    Queued,
    Running,
    Stopping,
    Finished,
    Stopped,
    Failed,
    Canceled,
}

impl TestStatus {
    pub fn is_active(self) -> bool {
        matches!(self, Self::Queued | Self::Running | Self::Stopping)
    }
    pub fn is_done(self) -> bool {
        matches!(
            self,
            Self::Finished | Self::Stopped | Self::Failed | Self::Canceled
        )
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct TestOptions {
    pub vusers: u64,
    pub duration: String,
    pub ramp_up: String,
    pub iterations: Option<u64>,
    pub graceful_stop: String,
    pub timeout: String,
    pub insecure: bool,
}

impl From<&sgrinder_engine::Options> for TestOptions {
    fn from(o: &sgrinder_engine::Options) -> Self {
        let f = |d| humantime::format_duration(d).to_string();
        Self {
            vusers: o.vusers,
            duration: f(o.duration),
            ramp_up: f(o.ramp_up),
            iterations: o.iterations,
            graceful_stop: f(o.graceful_stop),
            timeout: f(o.timeout),
            insecure: o.insecure,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct RequestTick {
    pub requests: u64,
    pub errors: u64,
    pub mean_ms: f64,
    pub mttfb_ms: f64,
    pub bytes: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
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
    pub new_script_errors: Vec<String>,
    /// Arrival-rate tests: iterations that could not start because no vuser was free.
    #[serde(default)]
    pub dropped_iterations: u64,
    pub mean_ms: f64,
    pub mttfb_ms: f64,
    pub bytes: u64,
    pub per_request: BTreeMap<String, RequestTick>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct LatencySummary {
    pub count: u64,
    pub errors: u64,
    pub bytes: u64,
    pub mean_ms: f64,
    pub min_ms: f64,
    pub p50_ms: f64,
    pub p90_ms: f64,
    pub p95_ms: f64,
    pub p99_ms: f64,
    pub max_ms: f64,
    pub stddev_ms: f64,
    pub mttfb_ms: f64,
    pub peak_rps: f64,
    pub statuses: BTreeMap<String, u64>,
    pub error_kinds: BTreeMap<String, u64>,
    /// Where the time went. None if no agent measured it (0.2.0 and older).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phases: Option<PhaseReport>,
}

/// How many requests took how long, and when. Covers the whole test like the timeline,
/// ignored samples included.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Heatmap {
    /// Where each column ends, in seconds since the start. The first one starts at 0.
    pub until_secs: Vec<f64>,
    /// Edges of the rows in milliseconds, lowest first: one more than there are rows.
    pub edges_ms: Vec<f64>,
    /// (column, row, requests) of the cells that are not empty.
    pub cells: Vec<(u32, u32, u64)>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CheckSummary {
    pub passes: u64,
    pub fails: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Report {
    pub options: TestOptions,
    pub started_at_unix_ms: u64,
    pub duration_secs: f64,
    /// The part of the duration that the statistics cover, without ignored samples. Every
    /// average rate divides by it. None in reports of older versions.
    #[serde(default)]
    pub counted_secs: Option<f64>,
    /// Agents that did not finish the test (disconnected, frozen or failed).
    #[serde(default)]
    pub lost_agents: Vec<String>,
    pub end_reason: String,
    pub hard_stopped: bool,
    pub iterations: u64,
    pub rps: f64,
    pub total: LatencySummary,
    pub requests: BTreeMap<String, LatencySummary>,
    pub checks: BTreeMap<String, CheckSummary>,
    pub script_errors: BTreeMap<String, u64>,
    pub timeline: Vec<Tick>,
    pub monitors: Vec<MonitorSeries>,
    #[serde(default)]
    pub dropped_iterations: u64,
    /// Requests cut off at the end that had not waited long enough to count as failed.
    #[serde(default)]
    pub unfinished_requests: u64,
    /// Failed requests with their request and response (a few per error kind).
    #[serde(default)]
    pub error_samples: Vec<ErrorSample>,
    /// Set when the controller stopped the test because a target (SLO) was broken.
    #[serde(default)]
    pub abort_reason: Option<String>,
    /// None in reports of older versions.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub heatmap: Option<Heatmap>,
}

pub use sgrinder_engine::phases::PhaseReport;
pub use sgrinder_engine::stats::ErrorSample;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct MonitorSample {
    pub elapsed_secs: f64,
    pub cpu_pct: f64,
    pub mem_used_bytes: f64,
    pub mem_total_bytes: f64,
    pub rx_bps: f64,
    pub tx_bps: f64,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub custom: Option<Vec<f64>>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MonitorKind {
    Agent,
    Target,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct MonitorSeries {
    pub kind: MonitorKind,
    pub name: String,
    pub samples: Vec<MonitorSample>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug)]
#[serde(rename_all = "snake_case")]
pub enum LogLevel {
    Info,
    Warn,
    Error,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct LogEntry {
    pub at_unix_ms: u64,
    pub level: LogLevel,
    pub source: String,
    pub message: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct TargetHost {
    pub domain: String,
    pub ip: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct RampUp {
    pub enabled: bool,
    pub initial: u64,
    pub step: u64,
    pub initial_sleep: String,
    pub interval: String,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Threshold {
    Duration,
    Iterations,
}

/// Pass/fail targets shown at the top of the report and live view. `None` = not judged.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Slo {
    pub max_error_rate_pct: Option<f64>,
    pub max_p95_ms: Option<f64>,
    pub min_tps: Option<f64>,
    /// Stop the test when the error rate or p95 over the last `abort_window_secs`
    /// breaks its target (minimum TPS is not used: it is low during ramp-up).
    #[serde(default)]
    pub abort_on_breach: bool,
    #[serde(default = "default_abort_window")]
    pub abort_window_secs: u64,
}

fn default_abort_window() -> u64 {
    10
}

impl Default for Slo {
    fn default() -> Self {
        Self {
            max_error_rate_pct: Some(1.0),
            max_p95_ms: None,
            min_tps: None,
            abort_on_breach: false,
            abort_window_secs: default_abort_window(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum LoadModel {
    /// Closed model: a fixed number of vusers loop as fast as the script lets them.
    #[default]
    Vusers,
    /// Open model: a fixed number of iterations start per second (`rate`), whatever
    /// the server's speed; `vusers_per_agent` is the pool that runs them.
    Rate,
}

/// A test-level variable, readable in the script as `env.NAME`. Overrides a global one.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct EnvVar {
    pub name: String,
    pub value: String,
}

/// A data file a test reads (`data.csv("users.csv")`), pinned to a revision when the
/// test is saved so a later upload cannot change a finished test's input.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct DataFileRef {
    /// The name used in the script.
    pub name: String,
    /// Path in the script store.
    pub path: String,
    pub revision: u64,
    pub size: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct TestConfig {
    pub agents: u64,
    pub vusers_per_agent: u64,
    pub region: Option<String>,
    pub script_path: String,
    pub script_revision: Option<u64>,
    pub target_hosts: Vec<TargetHost>,
    pub threshold: Threshold,
    pub duration: String,
    pub iterations: Option<u64>,
    pub ramp_up: RampUp,
    pub sampling_interval: u64,
    pub ignore_samples: u64,
    pub safe_distribution: bool,
    pub ignore_too_many_errors: bool,
    pub param: String,
    pub graceful_stop: String,
    pub timeout: String,
    pub insecure: bool,
    /// Older stored tests have no targets; they get the default (error rate <= 1%).
    #[serde(default)]
    pub slo: Slo,
    #[serde(default)]
    pub load_model: LoadModel,
    /// Iterations per second across all agents (`load_model = rate`).
    #[serde(default)]
    pub rate: Option<f64>,
    #[serde(default)]
    pub env: Vec<EnvVar>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TestRun {
    pub id: String,
    pub name: String,
    pub description: String,
    pub tags: Vec<String>,
    pub status: TestStatus,
    pub created_at_unix_ms: u64,
    pub scheduled_at_unix_ms: Option<u64>,
    pub started_at_unix_ms: Option<u64>,
    pub config: TestConfig,
    pub script: String,
    pub script_revision: u64,
    pub options: TestOptions,
    pub report: Option<Report>,
    pub error: Option<String>,
    pub comment: String,
    pub logs: Vec<LogEntry>,
    /// The reference run other runs of the same script are compared with.
    #[serde(default)]
    pub baseline: bool,
    #[serde(default)]
    pub data_files: Vec<DataFileRef>,
}

#[derive(Serialize, Clone, Debug)]
pub struct RunSummary {
    pub duration_secs: f64,
    pub rps: f64,
    pub peak_rps: f64,
    pub requests: u64,
    pub errors: u64,
    pub mean_ms: f64,
    pub p95_ms: f64,
    pub p99_ms: f64,
    pub iterations: u64,
    /// Iterations that a script error ended.
    pub script_errors: u64,
    pub lost_agents: Vec<String>,
    pub end_reason: String,
    pub abort_reason: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct TestRunSummary {
    pub id: String,
    pub name: String,
    pub tags: Vec<String>,
    pub status: TestStatus,
    pub created_at_unix_ms: u64,
    pub scheduled_at_unix_ms: Option<u64>,
    pub started_at_unix_ms: Option<u64>,
    pub script_path: String,
    pub config: TestConfig,
    /// Why a failed test failed, shown as one line in the list.
    pub error: Option<String>,
    pub summary: Option<RunSummary>,
    pub baseline: bool,
}

impl From<&TestRun> for TestRunSummary {
    fn from(t: &TestRun) -> Self {
        Self {
            id: t.id.clone(),
            name: t.name.clone(),
            tags: t.tags.clone(),
            status: t.status,
            created_at_unix_ms: t.created_at_unix_ms,
            scheduled_at_unix_ms: t.scheduled_at_unix_ms,
            started_at_unix_ms: t.started_at_unix_ms,
            script_path: t.config.script_path.clone(),
            config: t.config.clone(),
            error: t.error.clone(),
            summary: t.report.as_ref().map(|r| RunSummary {
                duration_secs: r.duration_secs,
                rps: r.rps,
                peak_rps: r.total.peak_rps,
                requests: r.total.count,
                errors: r.total.errors,
                mean_ms: r.total.mean_ms,
                p95_ms: r.total.p95_ms,
                p99_ms: r.total.p99_ms,
                iterations: r.iterations,
                script_errors: r.script_errors.values().sum(),
                lost_agents: r.lost_agents.clone(),
                end_reason: r.end_reason.clone(),
                abort_reason: r.abort_reason.clone(),
            }),
            baseline: t.baseline,
        }
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct TestListPage {
    pub items: Vec<TestRunSummary>,
    pub total: usize,
    pub tags: Vec<String>,
}

#[derive(Deserialize, Debug)]
pub struct CreateTestRequest {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub tags: Vec<String>,
    pub config: TestConfig,
    pub scheduled_at_unix_ms: Option<u64>,
    /// false = save only (status `ready`); start later from the test page.
    #[serde(default = "yes")]
    pub start: bool,
}

fn yes() -> bool {
    true
}

#[derive(Serialize, Clone, Debug)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LiveEvent {
    Snapshot {
        test: Box<TestRun>,
        timeline: Vec<Tick>,
        monitors: Vec<MonitorSeries>,
        error_samples: Vec<ErrorSample>,
    },
    /// New failed-request samples while the test runs.
    ErrorSamples {
        samples: Vec<ErrorSample>,
    },
    Tick {
        tick: Tick,
    },
    Status {
        status: TestStatus,
        error: Option<String>,
    },
    Report {
        report: Box<Report>,
    },
    Monitor {
        kind: MonitorKind,
        name: String,
        sample: MonitorSample,
    },
    Log {
        entry: LogEntry,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ScriptEntry {
    pub path: String,
    pub kind: String,
    pub size: u64,
    pub revision: u64,
    pub modified_at_unix_ms: u64,
    pub message: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct ScriptFile {
    pub path: String,
    pub content: String,
    pub revision: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ScriptRevision {
    pub revision: u64,
    pub at_unix_ms: u64,
    pub message: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct ScriptValidation {
    pub ok: bool,
    pub log: Vec<String>,
    pub options: Option<TestOptions>,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AgentState {
    Ready,
    Busy,
    Offline,
    #[allow(dead_code)]
    Updating,
}

#[derive(Serialize, Clone, Debug)]
pub struct Agent {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub region: String,
    pub version: String,
    pub state: AgentState,
    pub approved: bool,
    pub cpu_pct: f64,
    pub mem_used_bytes: u64,
    pub mem_total_bytes: u64,
    pub rx_bps: f64,
    pub tx_bps: f64,
    pub test_id: Option<String>,
}
