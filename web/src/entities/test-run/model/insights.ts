import type { ErrorSample, MonitorSeries, Report, TestConfig, Tick } from '@/shared/api'
import { parseDurationSecs } from '@/shared/lib'
import { agentSaturation, SATURATED_CPU } from './saturation'

/**
 * 1초 구간 값(Tick)에서 이상을 찾습니다. AI 없이 정해진 규칙으로만 판단하고,
 * 알리는 수치는 모두 엔진이 잰 구간 값 중 하나입니다("평소"는 앞선 정상 구간들의 가운데 값).
 *
 * 같은 부하에서만 비교합니다. 램프업으로 vuser 가 늘어 느려진 것은 이상이 아니라 포화 여부로 봅니다.
 */

/** 이만큼 연달아 벗어나야 이상으로 봄. 한두 구간 튀는 것은 흔함 */
const STREAK = 3
/** 구간의 요청이 이보다 적으면 p95 와 TPS 가 우연에 좌우됨 */
const MIN_REQUESTS = 20
const MIN_BASELINE = 5
const BASELINE_TICKS = 30
/** 이보다 작은 차이는 몇 배든 무시 (빠른 서버의 1ms → 3ms) */
const MIN_LATENCY_MS = 20
/** 이 안에 다시 나타나면 같은 이상이 이어진 것으로 봄 */
const MERGE_SECS = 10
const WARM_UP_SECS = 5
const TARGET_BUSY_CPU = 90

export type Symptom = 'errors' | 'latency' | 'tps'

export interface Evidence {
  /** 그때 CPU 가 한계였던 에이전트: 서버가 아니라 부하를 만드는 쪽 문제일 수 있음 */
  agent?: { name: string; cpu: number }
  target?: { name: string; cpu: number }
  /** 가장 많이 느려진 요청 */
  slowest?: { name: string; base: number; cur: number }
  /** 에러 대부분이 난 요청 */
  failing?: { name: string; share: number }
  /** 그때 실패한 요청에 찍힌 에러 */
  errors?: string[]
}

interface Base {
  /** 같은 이상이면 실행이 이어지는 동안 바뀌지 않음 */
  key: string
  from: number
  to: number
  evidence: Evidence
}

export interface Incident extends Base {
  kind: 'incident'
  /** 아직 이어지는 중 (또는 이어진 채로 끝남) */
  ongoing: boolean
  latency?: { base: number; peak: number }
  /** 에러율 (0~1) */
  errors?: { peak: number; fromStart: boolean }
  tps?: { base: number; low: number }
}

export interface Saturation extends Base {
  kind: 'saturation'
  /** TPS 가 더 늘지 않기 시작한 vuser 수 */
  vusers: number
  topVusers: number
  tps: number
  p95Before: number
  p95After: number
}

export interface Drift extends Base {
  kind: 'drift'
  p95Before: number
  p95After: number
}

export type Finding = Incident | Saturation | Drift

export interface InsightInput {
  ticks: Tick[]
  config: TestConfig
  monitors?: MonitorSeries[]
  errorSamples?: ErrorSample[]
  startedAt?: number | null
  /** 사람이나 자동 중지로 끝남: 멈추는 동안 TPS 가 떨어지는 것은 이상이 아님 */
  interrupted?: boolean
}

/** 가운데 값. 짝수 개면 두 값의 평균 대신 작은 쪽을 골라, 실제로 잰 값만 나오게 함 */
function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b)
  return s[(s.length - 1) >> 1] ?? 0
}

/** 몇 시간짜리 실행도 되도록 Math.max(...배열) 대신 */
const maxOf = (v: number[]) => v.reduce((a, b) => Math.max(a, b), 0)
const errRate = (t: Tick) => (t.requests > 0 ? t.errors / t.requests : 0)
const isRate = (c: TestConfig) => c.load_model === 'rate'

export function findInsights(input: InsightInput): Finding[] {
  const c = input.config
  // 정한 시간이 지난 뒤는 남은 요청을 정리하는 구간
  const end = c.threshold === 'duration' ? parseDurationSecs(c.duration) || Infinity : Infinity
  const ticks = input.ticks.filter((t) => t.elapsed_secs <= end)
  if (ticks.length < STREAK) return []
  const incidents = findIncidents(ticks, c, !!input.interrupted)
  const inIncident = (t: Tick) => incidents.some((i) => t.elapsed_secs >= i.from && t.elapsed_secs <= i.to)
  const calm = ticks.filter((t) => !inIncident(t))
  const found: Finding[] = [...incidents]
  const sat = isRate(c) ? null : findSaturation(calm)
  if (sat) found.push(sat)
  const drift = findDrift(calm, c)
  if (drift) found.push(drift)
  for (const f of found) f.evidence = evidenceFor(f, ticks, calm, input)
  return found.sort((a, b) => a.from - b.from)
}

function findIncidents(ticks: Tick[], c: TestConfig, interrupted: boolean): Incident[] {
  const warmUp = ticks[0].elapsed_secs + Math.max(WARM_UP_SECS, c.ignore_samples * Math.max(1, c.sampling_interval))
  const rampEnd = isRate(c) && c.ramp_up.enabled ? parseDurationSecs(c.ramp_up.interval) : 0
  const errorLimit = Math.max(1, c.slo?.max_error_rate_pct ?? 0) / 100
  const load = (t: Tick) => (isRate(c) ? 1 : t.active_vusers)
  const normal: Tick[] = []
  const out: Incident[] = []
  let open: Incident | null = null
  let calmRun = 0
  const streak: Record<Symptom, { from: number; n: number; base: number }> = {
    errors: { from: 0, n: 0, base: 0 },
    latency: { from: 0, n: 0, base: 0 },
    tps: { from: 0, n: 0, base: 0 },
  }

  for (const [idx, t] of ticks.entries()) {
    const x = t.elapsed_secs
    const near: Tick[] = []
    for (let i = normal.length - 1; i >= 0 && i >= normal.length - 300 && near.length < BASELINE_TICKS; i--) {
      if (Math.abs(load(normal[i]) - load(t)) <= load(t) * 0.15) near.push(normal[i])
    }
    const comparable = near.length >= MIN_BASELINE && load(t) > 0
    const p95 = median(near.map((n) => n.p95_ms))
    const rps = median(near.map((n) => n.rps))
    const usual = median(normal.slice(-BASELINE_TICKS).map(errRate))
    const bad: Record<Symptom, boolean> = {
      errors: t.errors >= 3 && errRate(t) > Math.max(errorLimit, usual * 3),
      latency: comparable && t.requests >= MIN_REQUESTS && t.p95_ms >= p95 * 2 && t.p95_ms - p95 >= MIN_LATENCY_MS,
      tps: comparable && rps >= MIN_REQUESTS && t.rps < rps * 0.6,
    }
    const base: Record<Symptom, number> = { errors: usual, latency: p95, tps: rps }
    for (const s of ['errors', 'latency', 'tps'] as const) {
      const k = streak[s]
      if (!bad[s]) {
        k.n = 0
        continue
      }
      if (k.n++ === 0) Object.assign(k, { from: x, base: base[s] })
      if (k.n < STREAK) continue
      if (!open) {
        const last = out[out.length - 1]
        if (last && k.from - last.to <= MERGE_SECS) open = last
        else out.push((open = { kind: 'incident', key: `incident:${k.from}`, from: k.from, to: x, ongoing: true, evidence: {} }))
        open.ongoing = true
      }
      open.to = x
      // 이어진 구간 전체에서 가장 나쁜 값. 막 이상으로 정해졌으면 세는 동안의 구간도 넣음
      const run = k.n === STREAK ? ticks.slice(idx - STREAK + 1, idx + 1) : [t]
      if (s === 'latency') open.latency = { base: open.latency?.base ?? k.base, peak: Math.max(open.latency?.peak ?? 0, ...run.map((q) => q.p95_ms)) }
      if (s === 'tps') open.tps = { base: open.tps?.base ?? k.base, low: Math.min(open.tps?.low ?? Infinity, ...run.map((q) => q.rps)) }
      if (s === 'errors')
        open.errors = { peak: Math.max(open.errors?.peak ?? 0, ...run.map(errRate)), fromStart: open.errors?.fromStart ?? k.from <= ticks[0].elapsed_secs + 2 }
    }
    if (bad.errors || bad.latency || bad.tps) {
      calmRun = 0
      continue
    }
    if (open && ++calmRun >= STREAK) {
      open.ongoing = false
      open = null
      calmRun = 0
    }
    if (x > warmUp && x > rampEnd && t.requests > 0) normal.push(t)
  }
  return interrupted ? out.filter((i) => !(i.ongoing && i.tps && !i.latency && !i.errors)) : out
}

/** 앞뒤 한 구간까지 세 값의 가운데. 한 구간만 튄 값에 끌려가지 않게 */
const smooth = (ticks: Tick[], pick: (t: Tick) => number) => ticks.map((_, i) => median(ticks.slice(Math.max(0, i - 1), i + 2).map(pick)))

/** vuser 를 1.5배 넘게 늘렸는데 TPS 는 거의 그대로이고 응답만 느려졌는지 */
function findSaturation(all: Tick[]): Saturation | null {
  const ticks = all.filter((t) => t.requests >= MIN_REQUESTS && t.active_vusers > 0)
  const rps = smooth(ticks, (t) => t.rps)
  const p95 = smooth(ticks, (t) => t.p95_ms)
  let n = 0
  let j = -1
  let hit = -1
  let ref = -1
  let top = 0
  for (let i = 0; i < ticks.length && hit < 0; i++) {
    // 늘어나는 동안만 봄 (끝날 때 줄어드는 구간 제외)
    if (ticks[i].active_vusers < top) continue
    top = ticks[i].active_vusers
    while (j + 1 < i && ticks[j + 1].active_vusers <= top / 1.5) j++
    const flat = j >= 0 && rps[i] < rps[j] * 1.1 && p95[i] >= p95[j] * 1.3 && p95[i] - p95[j] >= 5
    n = flat ? n + 1 : 0
    if (n >= STREAK) [hit, ref] = [i, j]
  }
  if (hit < 0) return null
  const most = maxOf(rps)
  const knee = rps.findIndex((v) => v >= most * 0.95)
  // 최고 TPS 가 부하를 다 올린 뒤에 나왔으면 꺾인 자리라고 할 수 없음
  const topVusers = maxOf(ticks.map((t) => t.active_vusers))
  if (ticks[knee].active_vusers > topVusers / 1.2) return null
  const at = Math.min(knee, ref)
  const last = ticks.findIndex((t) => t.active_vusers >= topVusers * 0.98)
  return {
    kind: 'saturation',
    key: 'saturation',
    from: ticks[knee].elapsed_secs,
    to: Math.max(ticks[hit].elapsed_secs, ticks[last].elapsed_secs),
    vusers: ticks[knee].active_vusers,
    topVusers,
    tps: rps[knee],
    p95Before: p95[at],
    p95After: p95[Math.max(hit, last)],
    evidence: {},
  }
}

/** 부하는 그대로인데 응답이 조금씩 계속 느려지는지 (메모리 누수, 쌓이는 큐나 데이터) */
function findDrift(calm: Tick[], c: TestConfig): Drift | null {
  const top = maxOf(calm.map((t) => t.active_vusers))
  const rampEnd = isRate(c) && c.ramp_up.enabled ? parseDurationSecs(c.ramp_up.interval) : 0
  const steady = calm.filter((t) => t.requests >= MIN_REQUESTS && t.elapsed_secs > rampEnd && (isRate(c) || t.active_vusers >= top * 0.9)).slice(WARM_UP_SECS)
  if (steady.length < 40) return null
  const [first, last] = [steady[0], steady[steady.length - 1]]
  if (last.elapsed_secs - first.elapsed_secs < 60) return null
  const q = Math.floor(steady.length / 4)
  const m = [0, 1, 2, 3].map((k) => median(steady.slice(k * q, k === 3 ? undefined : (k + 1) * q).map((t) => t.p95_ms)))
  if (!(m[0] < m[1] && m[1] < m[2] && m[2] < m[3]) || m[3] < m[0] * 1.5 || m[3] - m[0] < MIN_LATENCY_MS) return null
  return { kind: 'drift', key: 'drift', from: first.elapsed_secs, to: last.elapsed_secs, p95Before: m[0], p95After: m[3], evidence: {} }
}

function evidenceFor(f: Finding, ticks: Tick[], calm: Tick[], input: InsightInput): Evidence {
  const e: Evidence = {}
  const pad = Math.max(1, input.config.sampling_interval)
  const busiest = (kind: 'agent' | 'target', limit: number) => {
    let best: { name: string; cpu: number } | undefined
    for (const m of input.monitors ?? []) {
      if (m.kind !== kind) continue
      for (const s of m.samples) {
        if (s.elapsed_secs < f.from - pad || s.elapsed_secs > f.to + pad || s.cpu_pct < limit) continue
        if (!best || s.cpu_pct > best.cpu) best = { name: m.name, cpu: s.cpu_pct }
      }
    }
    return best
  }
  e.agent = busiest('agent', SATURATED_CPU)
  e.target = busiest('target', TARGET_BUSY_CPU)
  if (f.kind !== 'incident') return e

  const during = ticks.filter((t) => t.elapsed_secs >= f.from && t.elapsed_secs <= f.to)
  const before = calm.filter((t) => t.elapsed_secs < f.from).slice(-BASELINE_TICKS)
  const [cur, base] = [byRequest(during), byRequest(before)]
  if (cur.size > 1 && f.latency) {
    let ratio = 1.5
    for (const [name, r] of cur) {
      const b = base.get(name)
      if (!b || r.requests < 5 || b.requests < 5 || b.mean <= 0 || r.mean / b.mean < ratio) continue
      ratio = r.mean / b.mean
      e.slowest = { name, base: b.mean, cur: r.mean }
    }
  }
  if (f.errors) {
    const total = [...cur.values()].reduce((a, r) => a + r.errors, 0)
    for (const [name, r] of cur) if (cur.size > 1 && total > 0 && r.errors / total >= 0.6) e.failing = { name, share: r.errors / total }
    if (input.startedAt) {
      const at = (s: ErrorSample) => (s.at_unix_ms - input.startedAt!) / 1000
      const seen = (input.errorSamples ?? []).filter((s) => !s.error.startsWith('check:') && at(s) >= f.from - 2 && at(s) <= f.to + 2)
      const names = [...new Set(seen.map((s) => s.error))]
      if (names.length) e.errors = names.slice(0, 3)
    }
  }
  return e
}

function byRequest(ticks: Tick[]) {
  const m = new Map<string, { requests: number; errors: number; sum: number; mean: number }>()
  for (const t of ticks) {
    for (const [name, r] of Object.entries(t.per_request ?? {})) {
      const a = m.get(name) ?? { requests: 0, errors: 0, sum: 0, mean: 0 }
      a.requests += r.requests
      a.errors += r.errors
      a.sum += r.mean_ms * r.requests
      a.mean = a.requests ? a.sum / a.requests : 0
      m.set(name, a)
    }
  }
  return m
}

// ── 지난 실행과 비교 ───────────────────────────────────────────────

/** 두 리포트에서 p95 가 가장 많이 느려진 요청. 부하 모양이 같을 때만 부를 것 */
export function slowedRequest(base: Report, cur: Report): { name: string; base: number; cur: number } | null {
  let best: { name: string; base: number; cur: number } | null = null
  let ratio = 1.1
  if (Object.keys(cur.requests).length < 2) return null
  for (const [name, r] of Object.entries(cur.requests)) {
    const b = base.requests[name]
    if (!b || b.count < MIN_REQUESTS || r.count < MIN_REQUESTS || b.p95_ms <= 0 || r.p95_ms / b.p95_ms < ratio) continue
    ratio = r.p95_ms / b.p95_ms
    best = { name, base: b.p95_ms, cur: r.p95_ms }
  }
  return best
}

// ── 다음 테스트 ────────────────────────────────────────────────────

export type NextReason =
  | 'more-agents'
  | 'more-vusers'
  | 'start-small'
  | 'repeat'
  | 'longer-drift'
  | 'hold-limit'
  | 'lower'
  | 'longer'
  | 'higher'

export type TestPatch = Partial<Pick<TestConfig, 'agents' | 'vusers_per_agent' | 'duration' | 'rate'>>

export interface NextTest {
  reason: NextReason
  patch: TestPatch
}

const secsText = (s: number) => (s % 60 === 0 ? `${s / 60}m` : `${s}s`)

/** 이번 결과로 가장 해 볼 만한 다음 테스트 하나. 설정만 제안하고, 저장과 실행은 사람이 합니다. */
export function suggestNext(p: { config: TestConfig; report: Report; findings: Finding[]; goalsMet: boolean; worse: boolean }): NextTest | null {
  const { config: c, report: r, findings } = p
  if (r.end_reason === 'init_failed' || r.total.count === 0) return null
  const rate = isRate(c)
  const timed = c.threshold === 'duration'
  const secs = timed ? parseDurationSecs(c.duration) : 0
  const incident = findings.find((f) => f.kind === 'incident')

  if (findings.some((f) => f.kind === 'incident' && f.errors?.fromStart && f.errors.peak >= 0.5))
    return { reason: 'start-small', patch: { agents: 1, vusers_per_agent: 1, ...(rate ? { rate: 1 } : {}), ...(timed ? { duration: '30s' } : {}) } }
  if (agentSaturation(r.monitors).length)
    return { reason: 'more-agents', patch: { agents: c.agents * 2, vusers_per_agent: Math.max(1, Math.ceil(c.vusers_per_agent / 2)) } }
  if (rate && (r.dropped_iterations ?? 0) > 0) return { reason: 'more-vusers', patch: { vusers_per_agent: c.vusers_per_agent * 2 } }
  if (incident || p.worse) return { reason: 'repeat', patch: {} }
  if (findings.some((f) => f.kind === 'drift') && secs) return { reason: 'longer-drift', patch: { duration: secsText(secs * 3) } }
  const sat = findings.find((f) => f.kind === 'saturation')
  if (sat) {
    const per = Math.max(1, Math.round(sat.vusers / c.agents))
    return { reason: 'hold-limit', patch: { vusers_per_agent: per, ...(timed ? { duration: secsText(Math.max(secs, 300)) } : {}) } }
  }
  if (!p.goalsMet) {
    if (rate && (c.rate ?? 0) >= 2) return { reason: 'lower', patch: { rate: Math.floor(c.rate! / 2) } }
    if (!rate && c.vusers_per_agent >= 2) return { reason: 'lower', patch: { vusers_per_agent: Math.floor(c.vusers_per_agent / 2) } }
    return { reason: 'repeat', patch: {} }
  }
  if (r.end_reason === 'interrupted') return { reason: 'repeat', patch: {} }
  if (timed && secs < 60) return { reason: 'longer', patch: { duration: '3m' } }
  return { reason: 'higher', patch: rate ? { rate: (c.rate ?? 1) * 2 } : { vusers_per_agent: c.vusers_per_agent * 2 } }
}

export function applyPatch(c: TestConfig, p: TestPatch): TestConfig {
  const next = { ...c, ...p }
  // 처음 띄울 수가 전체보다 많으면 저장할 수 없음
  if (next.ramp_up.initial > next.vusers_per_agent) next.ramp_up = { ...next.ramp_up, initial: next.vusers_per_agent }
  return next
}

/** 새 테스트 화면 주소. 열기만 하고 아무것도 저장하거나 실행하지 않음 */
export function nextTestHref(id: string, p: TestPatch): string {
  const q = new URLSearchParams({ from: id })
  if (p.agents != null) q.set('agents', String(p.agents))
  if (p.vusers_per_agent != null) q.set('vusers', String(p.vusers_per_agent))
  if (p.rate != null) q.set('rate', String(p.rate))
  if (p.duration != null) q.set('duration', p.duration)
  return `/tests/new?${q}`
}

/** 주소에서 바꿀 값을 읽음. 이상한 값은 버림 */
export function patchFromParams(q: URLSearchParams): TestPatch {
  const p: TestPatch = {}
  const int = (k: string) => {
    const n = Number(q.get(k))
    return Number.isInteger(n) && n > 0 ? n : undefined
  }
  const [agents, vusers, rate, duration] = [int('agents'), int('vusers'), int('rate'), q.get('duration')]
  if (agents) p.agents = agents
  if (vusers) p.vusers_per_agent = vusers
  if (rate) p.rate = rate
  if (duration && /^(\d+(ms|s|m|h)\s*)+$/.test(duration)) p.duration = duration
  return p
}
