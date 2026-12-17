import type { RequestTick } from '@/shared/api'
import type { RequestAccum } from './tick-series'

export interface SamplingRow {
  name: string
  tests: number
  errors: number
  mean_ms: number
  mttfb_ms: number
  tps: number
  peak_tps: number | null
  bytes_per_sec: number
}

export function rowsFromLatest(per: Record<string, RequestTick>, dt: number): SamplingRow[] {
  return Object.entries(per).map(([name, r]) => ({
    name,
    tests: r.requests - r.errors,
    errors: r.errors,
    mean_ms: r.mean_ms,
    mttfb_ms: r.mttfb_ms,
    tps: r.requests / dt,
    peak_tps: null,
    bytes_per_sec: r.bytes / dt,
  }))
}

export function rowsFromAccum(acc: Record<string, RequestAccum>, secs: number): SamplingRow[] {
  return Object.entries(acc).map(([name, a]) => ({
    name,
    tests: a.requests - a.errors,
    errors: a.errors,
    mean_ms: a.requests ? a.latSum / a.requests : 0,
    mttfb_ms: a.requests ? a.ttfbSum / a.requests : 0,
    tps: secs ? a.requests / secs : 0,
    peak_tps: a.peakRps,
    bytes_per_sec: secs ? a.bytes / secs : 0,
  }))
}

