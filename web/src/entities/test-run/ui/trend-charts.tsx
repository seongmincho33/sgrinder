import { useMemo } from 'react'
import { languageCode, tx } from '@/shared/i18n'
import { TimeSeriesChart, type ChartSeries } from '@/shared/ui'
import { fmtCompact, fmtMs } from '@/shared/lib'
import type { RunKpis } from '../model/compare'

const P95: ChartSeries[] = [
  { label: 'p95', color: '--series-1' },
  { label: tx('testRun.baselineP95'), color: '--text-3', dash: [4, 4] },
]
const TPS: ChartSeries[] = [
  { label: tx('testRun.averageTps'), color: '--series-2' },
  { label: tx('testRun.baselineTps'), color: '--text-3', dash: [4, 4] },
]

const md = new Intl.DateTimeFormat(languageCode(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

/**
 * Trend of p95 and TPS over runs of the same script (oldest → newest). The dashed line is the baseline run.
 * The x axis is the order of runs, labeled with dates.
 */
export function TrendCharts({ runs, syncKey }: { runs: RunKpis[]; syncKey?: string }) {
  const ordered = useMemo(() => [...runs].sort((a, b) => a.at - b.at), [runs])
  const base = ordered.find((r) => r.baseline)
  const xs = ordered.map((_, i) => i + 1)
  const fx = (v: number) => {
    const r = ordered[Math.round(v) - 1]
    return r && Number.isInteger(v) ? md.format(new Date(r.at)) : ''
  }
  const p95 = [xs, ordered.map((r) => r.p95_ms), ordered.map(() => base?.p95_ms ?? NaN)]
  const tps = [xs, ordered.map((r) => r.rps), ordered.map(() => base?.rps ?? NaN)]
  return (
    <div className="trend">
      <div>
        <p className="card__sub">{tx('testRun.p95ResponseTime')}</p>
        <TimeSeriesChart data-ui="chart-trend-p95" data={p95} version={ordered.length} series={base ? P95 : P95.slice(0, 1)} formatX={fx} formatY={fmtMs} height={150} syncKey={syncKey} />
      </div>
      <div>
        <p className="card__sub">{tx('testRun.averageTps')}</p>
        <TimeSeriesChart data-ui="chart-trend-tps" data={tps} version={ordered.length} series={base ? TPS : TPS.slice(0, 1)} formatX={fx} formatY={fmtCompact} height={150} syncKey={syncKey} />
      </div>
    </div>
  )
}
