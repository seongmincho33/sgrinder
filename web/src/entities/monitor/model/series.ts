import type { MonitorSample } from '@/shared/api'
import { TimeSeries } from '@/shared/lib'

export const MON_KEYS = ['cpu', 'memGb', 'memTotalGb', 'rx', 'tx', 'c1', 'c2', 'c3', 'c4', 'c5'] as const
export type MonitorTimeSeries = TimeSeries<(typeof MON_KEYS)[number]>

const GB = 1024 ** 3

export function monitorSeries(samples: MonitorSample[]): MonitorTimeSeries {
  const s: MonitorTimeSeries = new TimeSeries(MON_KEYS)
  for (const m of samples) {
    s.push(m.elapsed_secs, {
      cpu: m.cpu_pct,
      memGb: m.mem_used_bytes / GB,
      memTotalGb: m.mem_total_bytes / GB,
      rx: m.rx_bps,
      tx: m.tx_bps,
      c1: m.custom?.[0] ?? NaN,
      c2: m.custom?.[1] ?? NaN,
      c3: m.custom?.[2] ?? NaN,
      c4: m.custom?.[3] ?? NaN,
      c5: m.custom?.[4] ?? NaN,
    })
  }
  return s
}

/** Number of custom metrics defined on the target server (nGrinder custom monitor 1-5) */
export const customCount = (samples: MonitorSample[]) => Math.min(5, samples.reduce((n, s) => Math.max(n, s.custom?.length ?? 0), 0))
