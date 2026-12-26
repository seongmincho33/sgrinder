import type { RequestTick, Tick } from '@/shared/api'
import { TimeSeries } from '@/shared/lib'

export const TICK_KEYS = [
  'rps',
  'success',
  'errors',
  'errorRate',
  'failedChecks',
  'mean',
  'mttfb',
  'p50',
  'p95',
  'p99',
  'bps',
  'active',
  'target',
] as const
export type TickKey = (typeof TICK_KEYS)[number]
export type TickSeries = TimeSeries<TickKey>

export const createTickSeries = (): TickSeries => new TimeSeries(TICK_KEYS)

/** Interval length (sampling_interval). For the first point, elapsed itself. */
const span = (s: TimeSeries<string>, t: Tick) => {
  const prev = s.x.length ? s.x[s.x.length - 1] : 0
  return Math.max(1, t.elapsed_secs - (t.elapsed_secs > prev ? prev : 0))
}

export function pushTick(s: TickSeries, t: Tick) {
  const dt = span(s, t)
  s.push(t.elapsed_secs, {
    rps: t.rps,
    success: (t.requests - t.errors) / dt,
    errors: t.errors / dt,
    errorRate: t.requests > 0 ? (t.errors / t.requests) * 100 : 0,
    failedChecks: t.failed_checks / dt,
    mean: t.mean_ms ?? 0,
    mttfb: t.mttfb_ms ?? 0,
    p50: t.p50_ms,
    p95: t.p95_ms,
    p99: t.p99_ms,
    bps: (t.bytes ?? 0) / dt,
    active: t.active_vusers,
    target: t.target_vusers,
  })
}

export function seriesFromTimeline(timeline: Tick[]): TickSeries {
  const s = createTickSeries()
  for (const t of timeline) pushTick(s, t)
  return s
}

// ── Time series by request (test) name: nGrinder's per-test charts ──

export const REQ_KEYS = ['rps', 'errors', 'mean', 'mttfb', 'bps'] as const
export type RequestSeries = TimeSeries<(typeof REQ_KEYS)[number]>

export function pushRequestTicks(map: Map<string, RequestSeries>, t: Tick, dt: number) {
  for (const [name, r] of Object.entries(t.per_request ?? {})) {
    let s = map.get(name)
    if (!s) map.set(name, (s = new TimeSeries(REQ_KEYS)))
    pushRequest(s, t.elapsed_secs, r, dt)
  }
}

function pushRequest(s: RequestSeries, x: number, r: RequestTick, dt: number) {
  s.push(x, { rps: r.requests / dt, errors: r.errors / dt, mean: r.mean_ms, mttfb: r.mttfb_ms, bps: r.bytes / dt })
}

export function requestSeriesFromTimeline(timeline: Tick[]): Map<string, RequestSeries> {
  const map = new Map<string, RequestSeries>()
  let prev = 0
  for (const t of timeline) {
    pushRequestTicks(map, t, Math.max(1, t.elapsed_secs - prev))
    prev = t.elapsed_secs
  }
  return map
}

// ── Accumulated statistics (Accumulated on nGrinder's running screen) ──

export interface RequestAccum {
  requests: number
  errors: number
  latSum: number
  ttfbSum: number
  bytes: number
  peakRps: number
}

export const emptyAccum = (): RequestAccum => ({ requests: 0, errors: 0, latSum: 0, ttfbSum: 0, bytes: 0, peakRps: 0 })

export function accumulate(acc: Record<string, RequestAccum>, t: Tick, dt: number) {
  for (const [name, r] of Object.entries(t.per_request ?? {})) {
    const a = (acc[name] ??= emptyAccum())
    a.requests += r.requests
    a.errors += r.errors
    a.latSum += r.mean_ms * r.requests
    a.ttfbSum += r.mttfb_ms * r.requests
    a.bytes += r.bytes
    a.peakRps = Math.max(a.peakRps, r.requests / dt)
  }
}
