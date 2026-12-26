// 엔진(crates/engine)이 내보내는 구조와 필드 이름을 그대로 따릅니다.
// 엔진 쪽 정의: runner.rs 의 Tick, Report / stats.rs 의 LatencySummary / options.rs 의 Options.

export type TestStatus =
  /** 저장만 하고 아직 실행하지 않음 */
  | 'ready'
  | 'scheduled'
  | 'queued'
  | 'running'
  | 'stopping'
  | 'finished'
  | 'stopped'
  | 'failed'
  | 'canceled'

/** 엔진 Options 직렬화 결과. 시간 값은 humantime 문자열("30s", "1m 30s"). */
export interface TestOptions {
  vusers: number
  duration: string
  ramp_up: string
  iterations: number | null
  graceful_stop: string
  timeout: string
  insecure: boolean
  /** 도착률 모델: 에이전트 하나가 초당 시작하는 반복 수. 없으면 vuser 모델 */
  rate?: number | null
}

/** 1초마다 한 번 오는 실시간 진행 상황. */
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
  /** 이 구간에서 처음 본 스크립트 에러. */
  new_script_errors: string[]
  /** 평균 응답 시간 (nGrinder 의 Mean Test Time) */
  mean_ms: number
  /** 첫 바이트까지 평균 시간 (MTTFB) */
  mttfb_ms: number
  /** 받은 응답 바이트 */
  bytes: number
  /** 요청 이름(nGrinder 의 test)별 이 구간 값 */
  per_request: Record<string, RequestTick>
  /** 도착률 모델에서 vuser 가 모자라 시작하지 못한 반복 수 */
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
  /** 응답 시간 표준편차 (MTT standard deviation) */
  stddev_ms: number
  mttfb_ms: number
  /** 1초 구간 중 가장 높은 TPS */
  peak_rps: number
  /** HTTP 상태 코드 → 횟수. JSON 이므로 키는 문자열. */
  statuses: Record<string, number>
  /** 에러 분류(timeout, connect, http_5xx …) → 횟수. */
  error_kinds: Record<string, number>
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
  /** 에이전트와 대상 서버 자원 사용량 */
  monitors: MonitorSeries[]
  /** 도착률 모델에서 시작하지 못한 반복 수 */
  dropped_iterations?: number
  /** 끝날 때 잘렸지만 실패로 보기엔 기다린 시간이 짧은 요청 수. 다른 수치에는 들어 있지 않음 */
  unfinished_requests?: number
  /** 실패한 요청과 응답 (에러 종류마다 몇 건) */
  error_samples?: ErrorSample[]
  /** 목표를 넘어 자동으로 멈췄다면 그 이유 */
  abort_reason?: string | null
}

/** 실패한 요청 하나. 민감한 헤더와 비밀값은 가려지고, 본문은 4KB 까지만 */
export interface ErrorSample {
  at_unix_ms: number
  vu: number
  name: string
  method: string
  url: string
  /** 응답이 없으면 0 */
  status: number
  /** 'HTTP 500', 'timeout', 'check: 이름' … */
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

/** 에이전트나 대상 서버의 자원 사용량 한 점 (sampling_interval 마다). */
export interface MonitorSample {
  elapsed_secs: number
  cpu_pct: number
  mem_used_bytes: number
  mem_total_bytes: number
  /** 초당 받은/보낸 바이트 */
  rx_bps: number
  tx_bps: number
  /** 대상 서버에서 사용자가 정의한 값 (nGrinder custom monitor 1~5) */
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
  /** 'controller' 또는 에이전트 이름 */
  source: string
  message: string
}

export interface TargetHost {
  domain: string
  /** hosts 파일처럼 이 도메인을 특정 IP 로 고정 */
  ip: string | null
}

/**
 * 램프업. nGrinder 의 프로세스/스레드 램프업은 sgrinder 에서 vuser 단위 하나로 합칩니다
 * (sgrinder 의 vuser 는 비동기 태스크라 JVM 스레드처럼 프로세스로 나눌 필요가 없음).
 */
export interface RampUp {
  enabled: boolean
  /** 처음에 띄울 vuser 수 (에이전트당) */
  initial: number
  /** 단계마다 늘릴 vuser 수 */
  step: number
  /** 첫 vuser 를 띄우기 전 대기 */
  initial_sleep: string
  /** 단계 간격 */
  interval: string
}

/**
 * 테스트의 목표(SLO). 리포트와 실시간 화면 맨 위의 통과/실패 판정에 씁니다.
 * null 인 항목은 판정하지 않습니다.
 */
export interface Slo {
  /** 에러율 상한 (%) */
  max_error_rate_pct: number | null
  /** p95 응답 시간 상한 (ms) */
  max_p95_ms: number | null
  /** 평균 TPS 하한 */
  min_tps: number | null
  /** 에러율이나 p95 가 최근 abort_window_secs 동안 목표를 넘으면 테스트를 멈춤 */
  abort_on_breach?: boolean
  abort_window_secs?: number
}

/** vusers: 동시 사용자 수 고정 (닫힌 모델), rate: 초당 시작할 반복 수 고정 (열린 모델) */
export type LoadModel = 'vusers' | 'rate'

/** 테스트에서만 쓰는 변수. 스크립트에서 env.NAME 으로 읽고, 같은 이름의 전역 변수를 덮어씀 */
export interface EnvVar {
  name: string
  value: string
}

/** 전역 변수·비밀값 (설정 화면) */
export interface GlobalVar {
  name: string
  secret: boolean
  /** 비밀값이면 null (내려오지 않음) */
  value: string | null
  /** 비밀값 끝 두 글자 */
  hint: string | null
}

/** 저장할 때: 비밀값의 value 가 null 이면 기존 값을 그대로 둠 */
export interface GlobalVarInput {
  name: string
  secret: boolean
  value: string | null
}

/** 테스트가 읽는 데이터 파일. 저장할 때의 리비전으로 고정 */
export interface DataFileRef {
  name: string
  path: string
  revision: number
  size: number
}

/** 테스트 설정. nGrinder 의 Test Configuration 과 같은 항목. */
export interface TestConfig {
  agents: number
  vusers_per_agent: number
  region: string | null
  script_path: string
  /** null 이면 최신 리비전 */
  script_revision: number | null
  target_hosts: TargetHost[]
  /** 시간으로 끝낼지, vuser 당 반복 횟수로 끝낼지 */
  threshold: 'duration' | 'iterations'
  duration: string
  iterations: number | null
  ramp_up: RampUp
  /** 통계와 모니터링 수집 간격 (초) */
  sampling_interval: number
  /** 앞쪽 몇 개 구간을 통계에서 뺄지 (워밍업) */
  ignore_samples: number
  /** 에이전트를 한 대씩 시간차를 두고 시작 */
  safe_distribution: boolean
  /** 에러가 너무 많아도 테스트를 멈추지 않음 */
  ignore_too_many_errors: boolean
  /** 스크립트에서 param 으로 읽는 문자열 */
  param: string
  graceful_stop: string
  timeout: string
  insecure: boolean
  /** 목표. 예전에 저장된 테스트에는 없을 수 있음 */
  slo?: Slo
  load_model?: LoadModel
  /** 모든 에이전트를 합친 초당 시작 반복 수 (load_model = 'rate') */
  rate?: number | null
  env?: EnvVar[]
}

/** 컨트롤 API 가 관리하는 테스트 한 건. */
export interface TestRun {
  id: string
  name: string
  description: string
  tags: string[]
  status: TestStatus
  created_at_unix_ms: number
  /** 예약 실행이면 시작 예정 시각 */
  scheduled_at_unix_ms: number | null
  started_at_unix_ms: number | null
  config: TestConfig
  /** 실행에 쓴 스크립트 내용 (리비전 고정) */
  script: string
  script_revision: number
  /** 스크립트 options 와 config 를 합친, 엔진이 실제로 쓴 값 */
  options: TestOptions
  /** 끝난 테스트에만 있음. */
  report: Report | null
  /** status 가 failed 일 때 이유. */
  error: string | null
  /** 리포트에 남기는 코멘트 */
  comment: string
  logs: LogEntry[]
  /** 같은 스크립트의 다른 실행과 비교할 기준 실행 */
  baseline?: boolean
  data_files?: DataFileRef[]
}

/** 목록용 요약. report 전체(타임라인 포함)를 매번 내려받지 않기 위함. */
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
  /** status 가 failed 일 때 이유 (목록에서 한 줄로 보여줌) */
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
  /** running: 대기·실행·중지 중, scheduled: 예약, done: 리포트가 있는 테스트 */
  filter?: 'all' | 'running' | 'ready' | 'scheduled' | 'done'
  /** 이 스크립트로 돈 테스트만 (추이·비교용) */
  script?: string
  page?: number
  size?: number
}

export interface TestListPage {
  items: TestRunSummary[]
  total: number
  /** 모든 테스트에 쓰인 태그 (필터용) */
  tags: string[]
}

/** 스크립트의 options 를 덮어쓰는 값. CLI 플래그와 같은 의미. */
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
  /** null 이면 바로 시작 */
  scheduled_at_unix_ms: number | null
  /** false = 저장만 (상태 'ready'). 생략하면 true */
  start?: boolean
}

export type ScriptCheckResult =
  | { ok: true; options: TestOptions }
  | { ok: false; error: string }

/** WebSocket /api/tests/:id/live 로 오는 메시지. */
export type LiveEvent =
  /** 접속(또는 재접속) 직후 한 번. 지금까지의 타임라인 전체. */
  | { type: 'snapshot'; test: TestRun; timeline: Tick[]; monitors: MonitorSeries[]; error_samples?: ErrorSample[] }
  /** 실행 중 새로 모인 실패 요청 샘플 */
  | { type: 'error_samples'; samples: ErrorSample[] }
  | { type: 'tick'; tick: Tick }
  | { type: 'status'; status: TestStatus; error: string | null }
  /** 테스트가 끝나면 마지막으로 한 번. */
  | { type: 'report'; report: Report }
  /** sampling_interval 마다 에이전트/대상 서버 자원 사용량 */
  | { type: 'monitor'; kind: 'agent' | 'target'; name: string; sample: MonitorSample }
  /** 진행 메시지 (에이전트 접속, 램프업 단계, 에러 등) */
  | { type: 'log'; entry: LogEntry }

export const isActive = (s: TestStatus) => s === 'queued' || s === 'running' || s === 'stopping'

// ── 스크립트 저장소 ─────────────────────────────────────────────

export interface ScriptEntry {
  path: string
  kind: 'file' | 'dir'
  size: number
  revision: number
  modified_at_unix_ms: number
  /** 마지막 커밋 메시지 */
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

/** 1 vuser 로 한 번 돌려 보는 검증 (nGrinder 의 Validate) */
export interface ScriptValidation {
  ok: boolean
  /** 실행 로그 (요청, 응답 상태, print 출력, 에러) */
  log: string[]
  options: TestOptions | null
}

// ── 에이전트 ───────────────────────────────────────────────────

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
  /** 실행 중인 테스트 */
  test_id: string | null
}
