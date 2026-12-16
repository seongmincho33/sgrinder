import type { Tick } from '@/shared/api'
import { TimeSeries } from '@/shared/lib'

export const TICK_KEYS = [
  'rps',
  'errors',
  'errorRate',
  'failedChecks',
  'p50',
  'p95',
  'p99',
  'active',
  'target',
] as const
export type TickKey = (typeof TICK_KEYS)[number]
export type TickSeries = TimeSeries<TickKey>

export const createTickSeries = (): TickSeries => new TimeSeries(TICK_KEYS)

export function pushTick(s: TickSeries, t: Tick) {
  s.push(t.elapsed_secs, {
    rps: t.rps,
    errors: t.errors,
    errorRate: t.requests > 0 ? (t.errors / t.requests) * 100 : 0,
    failedChecks: t.failed_checks,
    p50: t.p50_ms,
    p95: t.p95_ms,
    p99: t.p99_ms,
    active: t.active_vusers,
    target: t.target_vusers,
  })
}

export function seriesFromTimeline(timeline: Tick[]): TickSeries {
  const s = createTickSeries()
  for (const t of timeline) pushTick(s, t)
  return s
}
