import { useMemo } from 'react'
import type { TestConfig } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { TimeSeriesChart, type ChartSeries } from '@/shared/ui'
import { fmtClock, fmtInt, parseDurationSecs } from '@/shared/lib'

const SERIES: ChartSeries[] = [{ label: tx('common.activeVusers'), color: '--series-1', fill: true }]
const RATE_SERIES: ChartSeries[] = [{ label: tx('configureTest.iterationsPerSecond'), color: '--series-1', fill: true }]

/** How the number of vusers grows over time with these settings (nGrinder's ramp-up chart). */
export function RampUpPreview({ config: c }: { config: TestConfig }) {
  const data = useMemo(() => {
    const r = c.ramp_up
    if (c.load_model === 'rate') {
      // Arrival rate: rises evenly from 0 to the target in one go (same rule as the engine)
      const ramp = r.enabled ? parseDurationSecs(r.interval) : 0
      const total = Math.max(parseDurationSecs(c.duration), 1)
      const target = c.rate ?? 0
      const n = Math.min(400, Math.ceil(total) + 1)
      const xs: number[] = []
      const ys: number[] = []
      for (let i = 0; i < n; i++) {
        const t = (total * i) / (n - 1)
        xs.push(t)
        ys.push(ramp > 0 && t < ramp ? (target * t) / ramp : target)
      }
      return [xs, ys]
    }
    const sleep = parseDurationSecs(r.initial_sleep)
    const interval = Math.max(0.001, parseDurationSecs(r.interval))
    const steps = Math.ceil((c.vusers_per_agent - r.initial) / Math.max(1, r.step))
    const rampEnd = sleep + Math.max(0, steps) * interval
    const total = c.threshold === 'duration' ? Math.max(parseDurationSecs(c.duration), 1) : rampEnd * 1.2 + 10
    const end = Math.min(total, Math.max(rampEnd * 1.3, 10))
    const xs: number[] = []
    const ys: number[] = []
    const gap = c.safe_distribution ? 1 : 0
    const n = Math.min(400, Math.ceil(end) + 1)
    for (let i = 0; i < n; i++) {
      const t = (end * i) / (n - 1)
      let v = 0
      for (let a = 0; a < c.agents; a++) {
        const ta = t - a * gap
        if (ta < 0) continue
        if (!r.enabled) v += c.vusers_per_agent
        else if (ta >= sleep) v += Math.min(c.vusers_per_agent, r.initial + r.step * Math.floor((ta - sleep) / interval))
      }
      xs.push(t)
      ys.push(v)
    }
    return [xs, ys]
  }, [c])
  return <TimeSeriesChart data={data} version={0} series={c.load_model === 'rate' ? RATE_SERIES : SERIES} formatX={fmtClock} formatY={fmtInt} integer height={160} />
}
