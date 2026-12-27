// Follows the structures and field names that the engine (crates/engine) produces.
// Defined in the engine: Tick, Report in runner.rs / LatencySummary in stats.rs / Options in options.rs.

export type TestStatus =
  /** Saved only, not run yet */
  | 'ready'
  | 'scheduled'
  | 'queued'
  | 'running'
  | 'stopping'
  | 'finished'
  | 'stopped'
  | 'failed'
  | 'canceled'

/** The engine's Options, serialized. Times are humantime strings ("30s", "1m 30s"). */
export interface TestOptions {
  vusers: number
  duration: string
  ramp_up: string
  iterations: number | null
  graceful_stop: string
  timeout: string
  insecure: boolean
  /** Arrival-rate model: iterations started per second by one agent. Without it, the vuser model */
  rate?: number | null
}

/** Live progress, once per second. */
export interface Tick {
  elapsed_secs: number
  active_vusers: number
  target_vusers: number
  requests: number
  errors: number
  rps: number
  p50_ms: number
  p95_ms: number
  p99_ms: number
  failed_checks: number
  /** Script errors first seen in this interval. */
  new_script_errors: string[]
  /** Mean response time (nGrinder's Mean Test Time) */
  mean_ms: number
  /** Mean time to first byte (MTTFB) */
  mttfb_ms: number
  /** Response bytes received */
  bytes: number
  /** Values of this interval by request name (nGrinder's test) */
  per_request: Record<string, RequestTick>
  /** Iterations that could not start in the arrival-rate model because no vuser was free */
  dropped_iterations?: number
}

export interface RequestTick {
  requests: number
  errors: number
  mean_ms: number
  mttfb_ms: number
  bytes: number
}

export interface LatencySummary {
  count: number
  errors: number
  bytes: number
  mean_ms: number
  min_ms: number
  p50_ms: number
  p90_ms: number
  p95_ms: number
  p99_ms: number
  max_ms: number
  /** Standard deviation of the response time (MTT standard deviation) */
  stddev_ms: number
  mttfb_ms: number
  /** Highest TPS of any one-second interval */
  peak_rps: number
  /** HTTP status code → count. Keys are strings because this is JSON. */
  statuses: Record<string, number>
  /** Kind of error (timeout, connect, http_5xx …) → count. */
  error_kinds: Record<string, number>
  /** Where the time went. Missing in reports of older versions, or if no agent measured it */
  phases?: PhaseReport | null
}

/** Steps of a request. 'wait' is from sending it until the response headers arrived */
export type PhaseName = 'dns' | 'tcp' | 'tls' | 'wait' | 'receive'

/** One step. The times cover only the `count` requests that had it: a reused connection needs no dns, tcp and tls */
export interface PhaseSummary {
  phase: PhaseName
  count: number
  mean_ms: number
  p50_ms: number
  p99_ms: number
  max_ms: number
}

/** All requests that took `from_ms` or longer, on average. A missing step counts as 0, so `phase_ms` adds up to `mean_ms` */
export interface PhaseGroup {
  requests: number
  from_ms: number
  mean_ms: number
  /** dns, tcp, tls, wait, receive */
  phase_ms: number[]
}

export interface PhaseReport {
  /** Requests that opened a connection instead of reusing one */
  connects: number
  phases: PhaseSummary[]
  /** Requests whose steps are known. Those sent through a proxy are missing */
  all: PhaseGroup
  /** The slowest 1% or a little more */
  slowest: PhaseGroup
}

/** Requests by finishing time and response time, for the whole test including ignored samples */
export interface Heatmap {
  /** End of each column in seconds. The first one starts at 0 */
  until_secs: number[]
  /** Edges of the rows, lowest first (one more than rows) */
  edges_ms: number[]
  /** [column, row, requests], without empty cells */
  cells: [number, number, number][]
}

export interface CheckSummary {
  passes: number
  fails: number
}

export type EndReason = 'duration' | 'iterations' | 'interrupted' | 'too_many_errors' | 'init_failed' | 'slo_breach' | 'overran' | 'agent_lost'

export interface Report {
  options: TestOptions
  started_at_unix_ms: number
  duration_secs: number
  /** Seconds the statistics cover, without ignored samples. Missing in reports of older versions */
  counted_secs?: number | null
  /** Agents that did not finish the test */
  lost_agents?: string[]
  end_reason: EndReason | string
  hard_stopped: boolean
  iterations: number
  rps: number
  total: LatencySummary
  requests: Record<string, LatencySummary>
  checks: Record<string, CheckSummary>
  script_errors: Record<string, number>
  timeline: Tick[]
  /** Resource use of agents and target servers */
  monitors: MonitorSeries[]
  /** Iterations that could not start in the arrival-rate model */
  dropped_iterations?: number
  /** Requests cut off at the end that had not waited long enough to count as failed. Not included in any other figure */
  unfinished_requests?: number
  /** Failed requests and responses (a few per kind of error) */
  error_samples?: ErrorSample[]
  /** The reason, if it stopped automatically because a goal was missed */
  abort_reason?: string | null
  /** Missing in reports of older versions */
  heatmap?: Heatmap | null
}

/** One failed request. Sensitive headers and secrets are masked, and the body is limited to 4 KB */
export interface ErrorSample {
  at_unix_ms: number
  vu: number
  name: string
  method: string
  url: string
  /** 0 without a response */
  status: number
  /** 'HTTP 500', 'timeout', 'check: name' … */
  error: string
  detail: string
  duration_ms: number
  request_headers: [string, string][]
  request_body: string
  request_bytes: number
  response_headers: [string, string][]
  response_body: string
  response_bytes: number
}

/** One point of an agent's or target server's resource use (every sampling_interval). */
export interface MonitorSample {
  elapsed_secs: number
  cpu_pct: number
  mem_used_bytes: number
  mem_total_bytes: number
  /** Bytes received/sent per second */
  rx_bps: number
  tx_bps: number
  /** Values defined by the user on the target server (nGrinder custom monitor 1-5) */
  custom?: number[]
}

export interface MonitorSeries {
  kind: 'agent' | 'target'
  name: string
  samples: MonitorSample[]
}

export interface LogEntry {
  at_unix_ms: number
  level: 'info' | 'warn' | 'error'
  /** 'controller' or the name of an agent */
  source: string
  message: string
}

export interface TargetHost {
  domain: string
  /** Pins this domain to an IP address, like a hosts file */
  ip: string | null
}

/**
 * Ramp-up. nGrinder's process and thread ramp-up is a single one by vuser in sgrinder
 * (sgrinder's vusers are asynchronous tasks and need no splitting into processes, unlike JVM threads).
 */
export interface RampUp {
  enabled: boolean
  /** Number of vusers to start with (per agent) */
  initial: number
  /** Vusers added at each step */
  step: number
  /** Wait before the first vuser starts */
  initial_sleep: string
  /** Time between steps */
  interval: string
}

/**
 * Goals of a test (SLO). Used for the pass/fail verdict at the top of the report and live screens.
 * Items that are null are not judged.
 */
export interface Slo {
  /** Highest allowed error rate (%) */
  max_error_rate_pct: number | null
  /** Highest allowed p95 response time (ms) */
  max_p95_ms: number | null
  /** Lowest allowed average TPS */
  min_tps: number | null
  /** Stops the test when the error rate or p95 misses its goal over the last abort_window_secs */
  abort_on_breach?: boolean
  abort_window_secs?: number
}

/** vusers: fixed number of concurrent users (closed model), rate: fixed number of iterations started per second (open model) */
export type LoadModel = 'vusers' | 'rate'

/** Variable for this test only. The script reads it as env.NAME, and it overrides a global variable of the same name */
export interface EnvVar {
  name: string
  value: string
}

/** Global variables and secrets (settings screen) */
export interface GlobalVar {
  name: string
  secret: boolean
  /** null for a secret (never sent) */
  value: string | null
  /** Last two characters of a secret */
  hint: string | null
}

/** When saving: a secret whose value is null keeps its current value */
export interface GlobalVarInput {
  name: string
  secret: boolean
  value: string | null
}

/** Data files the test reads. Pinned to their revisions at the time of saving */
export interface DataFileRef {
  name: string
  path: string
  revision: number
  size: number
}

/** Test settings. The same items as nGrinder's Test Configuration. */
export interface TestConfig {
  agents: number
  vusers_per_agent: number
  region: string | null
  script_path: string
  /** null means the latest revision */
  script_revision: number | null
  target_hosts: TargetHost[]
  /** Whether it ends by time or by iterations per vuser */
  threshold: 'duration' | 'iterations'
  duration: string
  iterations: number | null
  ramp_up: RampUp
  /** Interval for collecting statistics and monitoring (seconds) */
  sampling_interval: number
  /** How many of the first intervals to leave out of the statistics (warm-up) */
  ignore_samples: number
  /** Starts agents one after another */
  safe_distribution: boolean
  /** Does not stop the test even with too many errors */
  ignore_too_many_errors: boolean
  /** String the script reads as param */
  param: string
  graceful_stop: string
  timeout: string
  insecure: boolean
  /** Goals. Tests saved by an older version may not have them */
  slo?: Slo
  load_model?: LoadModel
  /** Iterations started per second by all agents together (load_model = 'rate') */
  rate?: number | null
  env?: EnvVar[]
}

/** One test managed by the control API. */
export interface TestRun {
  id: string
  name: string
  description: string
  tags: string[]
  status: TestStatus
  created_at_unix_ms: number
  /** Planned start time, if scheduled */
  scheduled_at_unix_ms: number | null
  started_at_unix_ms: number | null
  config: TestConfig
  /** Content of the script that was run (pinned revision) */
  script: string
  script_revision: number
  /** The values the engine really used: the script's options combined with config */
  options: TestOptions
  /** Only for finished tests. */
  report: Report | null
  /** The reason when status is failed. */
  error: string | null
  /** Comment kept with the report */
  comment: string
  logs: LogEntry[]
  /** The baseline run that other runs of the same script are compared with */
  baseline?: boolean
  data_files?: DataFileRef[]
}

/** Summary for the list, so that the whole report (with its timeline) is not downloaded every time. */
export interface TestRunSummary {
  id: string
  name: string
  tags: string[]
  status: TestStatus
  created_at_unix_ms: number
  scheduled_at_unix_ms: number | null
  started_at_unix_ms: number | null
  script_path: string
  config: TestConfig
  /** The reason when status is failed (shown on one line in the list) */
  error?: string | null
  summary: {
    duration_secs: number
    rps: number
    peak_rps: number
    requests: number
    errors: number
    mean_ms: number
    p95_ms: number
    p99_ms: number
    iterations?: number
    script_errors?: number
    lost_agents?: string[]
    end_reason?: string
    abort_reason?: string | null
  } | null
  baseline?: boolean
}

export interface TestListQuery {
  q?: string
  tag?: string
  /** running: queued, running or stopping; scheduled: scheduled; done: tests that have a report */
  filter?: 'all' | 'running' | 'ready' | 'scheduled' | 'done'
  /** Only tests that ran this script (for trends and comparison) */
  script?: string
  page?: number
  size?: number
}

export interface TestListPage {
  items: TestRunSummary[]
  total: number
  /** Tags used by any test (for the filter) */
  tags: string[]
}

/** Values that override the script's options. Same meaning as the command-line flags. */
export interface OptionOverrides {
  vusers?: number
  duration?: string
  ramp_up?: string
  iterations?: number
  graceful_stop?: string
  timeout?: string
  insecure?: boolean
}

export interface CreateTestRequest {
  name: string
  description: string
  tags: string[]
  config: TestConfig
  /** null starts it right away */
  scheduled_at_unix_ms: number | null
  /** false = save only (status 'ready'). true if omitted */
  start?: boolean
}

export type ScriptCheckResult =
  | { ok: true; options: TestOptions }
  | { ok: false; error: string }

/** Messages that arrive through WebSocket /api/tests/:id/live. */
export type LiveEvent =
  /** Once, right after connecting or reconnecting. The whole timeline so far. */
  | { type: 'snapshot'; test: TestRun; timeline: Tick[]; monitors: MonitorSeries[]; error_samples?: ErrorSample[] }
  /** Failed request samples newly collected during the run */
  | { type: 'error_samples'; samples: ErrorSample[] }
  | { type: 'tick'; tick: Tick }
  | { type: 'status'; status: TestStatus; error: string | null }
  /** Once, as the last message when the test ends. */
  | { type: 'report'; report: Report }
  /** Resource use of agents and target servers, every sampling_interval */
  | { type: 'monitor'; kind: 'agent' | 'target'; name: string; sample: MonitorSample }
  /** Progress messages (agents connecting, ramp-up steps, errors and so on) */
  | { type: 'log'; entry: LogEntry }

export const isActive = (s: TestStatus) => s === 'queued' || s === 'running' || s === 'stopping'

// ── Script storage ───────────────────────────────────────────────

export interface ScriptEntry {
  path: string
  kind: 'file' | 'dir'
  size: number
  revision: number
  modified_at_unix_ms: number
  /** Last commit message */
  message: string
}

export interface ScriptFile {
  path: string
  content: string
  revision: number
}

export interface ScriptRevision {
  revision: number
  at_unix_ms: number
  message: string
}

/** Validation that runs once with 1 vuser (nGrinder's Validate) */
export interface ScriptValidation {
  ok: boolean
  /** Log of the run (requests, response status, print output, errors) */
  log: string[]
  options: TestOptions | null
}

// ── Agents ───────────────────────────────────────────────────────

export type AgentState = 'ready' | 'busy' | 'offline' | 'updating'

export interface Agent {
  id: string
  name: string
  host: string
  port: number
  region: string
  version: string
  state: AgentState
  approved: boolean
  cpu_pct: number
  mem_used_bytes: number
  mem_total_bytes: number
  rx_bps: number
  tx_bps: number
  /** The test it is running */
  test_id: string | null
}
