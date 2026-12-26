import type { ErrorSample, MonitorSeries, Report, TestConfig, Tick } from '@/shared/api'
import { parseDurationSecs } from '@/shared/lib'
import { agentSaturation, SATURATED_CPU } from './saturation'

/**
 * Finds anomalies in one-second interval values (Tick). It uses fixed rules only, no AI,
 * and every figure it reports is an interval value measured by the engine ("usual" is the median of the earlier normal intervals).
 *
 * It compares only at the same load. Getting slower because ramp-up added vusers is not an anomaly but a question of saturation.
 */

/** This many intervals in a row must deviate to count as an anomaly. One or two spikes are common */
const STREAK = 3
/** With fewer requests than this in an interval, p95 and TPS depend on chance */
const MIN_REQUESTS = 20
const MIN_BASELINE = 5
const BASELINE_TICKS = 30
/** Ignore smaller differences, whatever the ratio (1ms → 3ms on a fast server) */
const MIN_LATENCY_MS = 20
/** If it comes back within this time, it is the same anomaly continuing */
const MERGE_SECS = 10
const WARM_UP_SECS = 5
const TARGET_BUSY_CPU = 90

export type Symptom = 'errors' | 'latency' | 'tps'

export interface Evidence {
  /** Agents whose CPU was at its limit then: the problem may be on the side that makes the load, not the server */
  agent?: { name: string; cpu: number }
  target?: { name: string; cpu: number }
  /** The request that slowed down the most */
  slowest?: { name: string; base: number; cur: number }
  /** The request with most of the errors */
  failing?: { name: string; share: number }
  /** The error recorded on the requests that failed then */
  errors?: string[]
}

interface Base {
  /** Stays the same for the same anomaly while the run continues */
  key: string
  from: number
  to: number
  evidence: Evidence
}

export interface Incident extends Base {
  kind: 'incident'
  /** Still going on (or the run ended during it) */
  ongoing: boolean
  latency?: { base: number; peak: number }
  /** Error rate (0-1) */
  errors?: { peak: number; fromStart: boolean }
  tps?: { base: number; low: number }
}

export interface Saturation extends Base {
  kind: 'saturation'
  /** Number of vusers from which TPS stopped growing */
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
  /** Ended by a person or by automatic stop: TPS falling while it stops is not an anomaly */
  interrupted?: boolean
}

/** Median. With an even count, takes the lower of the two instead of their average, so that only measured values appear */
function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b)
  return s[(s.length - 1) >> 1] ?? 0
}

/** Instead of Math.max(...array), so that runs of several hours work too */
const maxOf = (v: number[]) => v.reduce((a, b) => Math.max(a, b), 0)
const errRate = (t: Tick) => (t.requests > 0 ? t.errors / t.requests : 0)
const isRate = (c: TestConfig) => c.load_model === 'rate'

export function findInsights(input: InsightInput): Finding[] {
  const c = input.config
  // After the set time, only the remaining requests are being finished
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
      // Worst value over the whole stretch. If it has just been confirmed, include the intervals that were being counted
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

/** Median of three values, with one interval on each side, so that a single spike does not pull it */
const smooth = (ticks: Tick[], pick: (t: Tick) => number) => ticks.map((_, i) => median(ticks.slice(Math.max(0, i - 1), i + 2).map(pick)))

/** Whether vusers grew more than 1.5 times while TPS stayed about the same and only responses got slower */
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
    // Look only while the load is growing (not while it shrinks at the end)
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
  // If the highest TPS came after the load was fully up, it cannot be called a bend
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

/** Whether responses keep getting slower at a constant load (memory leak, growing queue or data) */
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

// ── Comparison with an earlier run ─────────────────────────────────

/** The request whose p95 slowed down the most between two reports. Call only when the load shape is the same */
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

// ── Next test ──────────────────────────────────────────────────────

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

/** The one next test most worth trying after this result. It only suggests settings; a person saves and runs it. */
export function suggestNext(p: { config: TestConfig; report: Report; findings: Finding[]; goalsMet: boolean; worse: boolean }): NextTest | null {
  const { config: c, report: r, findings } = p
  if (r.end_reason === 'init_failed' || r.total.count === 0) return null
  // Another load does not help a script that breaks
  if (!p.goalsMet && Object.keys(r.script_errors ?? {}).length) return null
  const rate = isRate(c)
  const timed = c.threshold === 'duration'
  const secs = timed ? parseDurationSecs(c.duration) : 0
  const incident = findings.find((f) => f.kind === 'incident')

  if (findings.some((f) => f.kind === 'incident' && f.errors?.fromStart && f.errors.peak >= 0.5))
    return { reason: 'start-small', patch: { agents: 1, vusers_per_agent: 1, ...(rate ? { rate: 1 } : {}), ...(timed ? { duration: '30s' } : {}) } }
  if (agentSaturation(r.monitors).length)
    return { reason: 'more-agents', patch: { agents: c.agents * 2, vusers_per_agent: Math.max(1, Math.ceil(c.vusers_per_agent / 2)) } }
  if (rate && (r.dropped_iterations ?? 0) > 0) return { reason: 'more-vusers', patch: { vusers_per_agent: c.vusers_per_agent * 2 } }
  if (incident || p.worse || r.lost_agents?.length) return { reason: 'repeat', patch: {} }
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
  // A test cannot be saved if the initial number is larger than the total
  if (next.ramp_up.initial > next.vusers_per_agent) next.ramp_up = { ...next.ramp_up, initial: next.vusers_per_agent }
  return next
}

/** Address of the new-test screen. It only opens it and does not save or run anything */
export function nextTestHref(id: string, p: TestPatch): string {
  const q = new URLSearchParams({ from: id })
  if (p.agents != null) q.set('agents', String(p.agents))
  if (p.vusers_per_agent != null) q.set('vusers', String(p.vusers_per_agent))
  if (p.rate != null) q.set('rate', String(p.rate))
  if (p.duration != null) q.set('duration', p.duration)
  return `/tests/new?${q}`
}

/** Reads the values to change from the address. Drops invalid ones */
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
