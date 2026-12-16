// 엔진(crates/engine)이 내보내는 구조와 필드 이름을 그대로 따릅니다.
// 엔진 쪽 정의: runner.rs 의 Tick, Report / stats.rs 의 LatencySummary / options.rs 의 Options.

export type TestStatus = 'queued' | 'running' | 'stopping' | 'finished' | 'stopped' | 'failed'

/** 엔진 Options 직렬화 결과. 시간 값은 humantime 문자열("30s", "1m 30s"). */
export interface TestOptions {
  vusers: number
  duration: string
  ramp_up: string
  iterations: number | null
  graceful_stop: string
  timeout: string
  insecure: boolean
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
  /** HTTP 상태 코드 → 횟수. JSON 이므로 키는 문자열. */
  statuses: Record<string, number>
  /** 에러 분류(timeout, connect, http_5xx …) → 횟수. */
  error_kinds: Record<string, number>
}

export interface CheckSummary {
  passes: number
  fails: number
}

export type EndReason = 'duration' | 'iterations' | 'interrupted'

export interface Report {
  options: TestOptions
  started_at_unix_ms: number
  duration_secs: number
  end_reason: EndReason | string
  hard_stopped: boolean
  iterations: number
  rps: number
  total: LatencySummary
  requests: Record<string, LatencySummary>
  checks: Record<string, CheckSummary>
  script_errors: Record<string, number>
  timeline: Tick[]
}

/** 컨트롤 API 가 관리하는 테스트 한 건. */
export interface TestRun {
  id: string
  name: string
  status: TestStatus
  created_at_unix_ms: number
  script: string
  options: TestOptions
  /** 끝난 테스트에만 있음. */
  report: Report | null
  /** status 가 failed 일 때 이유. */
  error: string | null
}

/** 목록용 요약. report 전체(타임라인 포함)를 매번 내려받지 않기 위함. */
export interface TestRunSummary {
  id: string
  name: string
  status: TestStatus
  created_at_unix_ms: number
  options: TestOptions
  summary: {
    duration_secs: number
    rps: number
    requests: number
    errors: number
    p95_ms: number
    p99_ms: number
  } | null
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
  script: string
  overrides: OptionOverrides
}

export type ScriptCheckResult =
  | { ok: true; options: TestOptions }
  | { ok: false; error: string }

/** WebSocket /api/tests/:id/live 로 오는 메시지. */
export type LiveEvent =
  /** 접속(또는 재접속) 직후 한 번. 지금까지의 타임라인 전체. */
  | { type: 'snapshot'; test: TestRun; timeline: Tick[] }
  | { type: 'tick'; tick: Tick }
  | { type: 'status'; status: TestStatus; error: string | null }
  /** 테스트가 끝나면 마지막으로 한 번. */
  | { type: 'report'; report: Report }

export const isActive = (s: TestStatus) => s === 'queued' || s === 'running' || s === 'stopping'
