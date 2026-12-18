import type { TestConfig } from '@/shared/api'

const DUR = /^\s*(\d+(\.\d+)?\s*(ms|s|m|h)\s*)+$|^\s*\d+(\.\d+)?\s*$/

export const isDuration = (s: string) => DUR.test(s)

/** 칸별 에러 메시지. 비어 있으면 통과. */
export function validateConfig(c: TestConfig, availableAgents: number | null): Partial<Record<string, string>> {
  const e: Record<string, string> = {}
  if (!c.script_path) e.script = '스크립트를 고르세요'
  if (!Number.isInteger(c.agents) || c.agents < 1) e.agents = '1 이상'
  else if (availableAgents !== null && c.agents > availableAgents) e.agents = `사용 가능한 에이전트는 ${availableAgents}대`
  if (!Number.isInteger(c.vusers_per_agent) || c.vusers_per_agent < 1) e.vusers = '1 이상'
  if (c.threshold === 'duration' && !isDuration(c.duration)) e.duration = '예: 30s, 10m, 1h30m'
  if (c.threshold === 'iterations' && (!c.iterations || c.iterations < 1)) e.iterations = '1 이상'
  if (c.ramp_up.enabled) {
    if (c.ramp_up.step < 1) e.rampStep = '1 이상'
    if (c.ramp_up.initial < 0) e.rampInitial = '0 이상'
    if (!isDuration(c.ramp_up.interval)) e.rampInterval = '예: 10s'
    if (!isDuration(c.ramp_up.initial_sleep)) e.rampSleep = '예: 0s'
  }
  if (c.sampling_interval < 1) e.sampling = '1초 이상'
  if (c.ignore_samples < 0) e.ignore = '0 이상'
  for (const h of c.target_hosts) {
    if (!h.domain.trim()) e.hosts = '도메인이 빈 줄이 있습니다'
    else if (h.ip && !/^[\d.:a-fA-F]+$/.test(h.ip)) e.hosts = `${h.domain}: IP 형식이 아닙니다`
  }
  const bad = (v: number | null | undefined) => v != null && (!Number.isFinite(v) || v < 0)
  if (bad(c.slo?.max_error_rate_pct)) e.sloErr = '0 이상 숫자'
  else if ((c.slo?.max_error_rate_pct ?? 0) > 100) e.sloErr = '100 이하'
  if (bad(c.slo?.max_p95_ms)) e.sloP95 = '0 이상 숫자'
  if (bad(c.slo?.min_tps)) e.sloTps = '0 이상 숫자'
  if (c.load_model === 'rate') {
    if (c.rate == null || !Number.isFinite(c.rate) || c.rate <= 0) e.rate = '0보다 큰 숫자'
  }
  if (c.slo?.abort_on_breach) {
    const w = c.slo.abort_window_secs ?? 10
    if (!Number.isInteger(w) || w < 3 || w > 120) e.abortWindow = '3~120초'
  }
  for (const v of c.env ?? []) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(v.name)) e.env = `변수 이름 "${v.name}": 영문자·숫자·밑줄만, 숫자로 시작하지 않게`
  }
  if (!isDuration(c.timeout)) e.timeout = '예: 30s'
  if (!isDuration(c.graceful_stop)) e.graceful = '예: 5s'
  return e
}
