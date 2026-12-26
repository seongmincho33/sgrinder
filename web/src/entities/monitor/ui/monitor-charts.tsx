import { useMemo } from 'react'
import type { MonitorSample } from '@/shared/api'
import { tr, tx } from '@/shared/i18n'
import { Empty, TimeSeriesChart, type ChartSeries, Term } from '@/shared/ui'
import { fmtBytes, fmtClock } from '@/shared/lib'
import { customCount, monitorSeries } from '../model/series'

const CPU: ChartSeries[] = [{ label: 'CPU', color: '--series-1', fill: true }]
const MEM: ChartSeries[] = [{ label: tx('monitor.used'), color: '--series-1', fill: true }]
const NET: ChartSeries[] = [
  { label: tx('monitor.received'), color: '--series-1' },
  { label: tx('monitor.sent'), color: '--series-2' },
]
const CUSTOM_KEYS = ['c1', 'c2', 'c3', 'c4', 'c5'] as const

const fmtPct = (v: number) => `${Math.round(v)}%`
const fmtGb = (v: number) => `${v.toFixed(v < 10 ? 2 : 1)} GB`
const fmtBps = (v: number) => `${fmtBytes(v)}/s`

/** CPU, memory, network (received/sent) and custom metrics. The same items as nGrinder's Monitor screen. */
export function MonitorCharts({
  samples,
  syncKey,
  formatX = fmtClock,
  height = 160,
}: {
  samples: MonitorSample[]
  syncKey?: string
  formatX?: (v: number) => string
  height?: number
}) {
  const s = useMemo(() => monitorSeries(samples), [samples])
  const n = customCount(samples)
  if (!samples.length) return <Empty>{tx('monitor.noDataCollectedYet')}</Empty>
  const total = samples[samples.length - 1].mem_total_bytes / 1024 ** 3
  const common = { version: s.version, formatX, syncKey, height }
  return (
    <div className="timeline-charts">
      <div>
        <h3 className="chart-title"><Term id="monitoring">CPU</Term></h3>
        <TimeSeriesChart data-ui="chart-cpu" data={s.aligned(['cpu'])} series={CPU} formatY={fmtPct} {...common} />
      </div>
      <div>
        <h3 className="chart-title">{tr('monitor.memoryTotal', { total: total ? <span className="card__sub">{tx('monitor.totalTotal', { total: fmtGb(total) })}</span> : null })}</h3>
        <TimeSeriesChart data-ui="chart-memory" data={s.aligned(['memGb'])} series={MEM} formatY={fmtGb} {...common} />
      </div>
      <div>
        <h3 className="chart-title"><Term id="monitoring">{tx('monitor.network')}</Term></h3>
        <TimeSeriesChart data-ui="chart-network" data={s.aligned(['rx', 'tx'])} series={NET} formatY={fmtBps} {...common} />
      </div>
      {CUSTOM_KEYS.slice(0, n).map((k, i) => (
        <div key={k}>
          <h3 className="chart-title">{tx('monitor.customMetric', { i: i + 1 })}</h3>
          <TimeSeriesChart data={s.aligned([k])} series={[{ label: `custom ${i + 1}`, color: '--series-3' }]} formatY={(v) => String(Math.round(v))} {...common} />
        </div>
      ))}
    </div>
  )
}
