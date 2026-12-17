import { useMemo } from 'react'
import type { MonitorSample } from '@/shared/api'
import { Empty, TimeSeriesChart, type ChartSeries, Term } from '@/shared/ui'
import { fmtBytes, fmtClock } from '@/shared/lib'
import { customCount, monitorSeries } from '../model/series'

const CPU: ChartSeries[] = [{ label: 'CPU', color: '--series-1', fill: true }]
const MEM: ChartSeries[] = [{ label: '사용 중', color: '--series-1', fill: true }]
const NET: ChartSeries[] = [
  { label: '받음', color: '--series-1' },
  { label: '보냄', color: '--series-2' },
]
const CUSTOM_KEYS = ['c1', 'c2', 'c3', 'c4', 'c5'] as const

const fmtPct = (v: number) => `${Math.round(v)}%`
const fmtGb = (v: number) => `${v.toFixed(v < 10 ? 2 : 1)} GB`
const fmtBps = (v: number) => `${fmtBytes(v)}/s`

/** CPU, 메모리, 네트워크(받음/보냄), 사용자 정의 지표. nGrinder 의 Monitor 화면과 같은 항목. */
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
  if (!samples.length) return <Empty>아직 수집된 값이 없습니다.</Empty>
  const total = samples[samples.length - 1].mem_total_bytes / 1024 ** 3
  const common = { version: s.version, formatX, syncKey, height }
  return (
    <div className="timeline-charts">
      <div>
        <h3 className="chart-title"><Term id="monitoring">CPU</Term></h3>
        <TimeSeriesChart data={s.aligned(['cpu'])} series={CPU} formatY={fmtPct} {...common} />
      </div>
      <div>
        <h3 className="chart-title">
          메모리{total ? <span className="card__sub"> · 전체 {fmtGb(total)}</span> : null}
        </h3>
        <TimeSeriesChart data={s.aligned(['memGb'])} series={MEM} formatY={fmtGb} {...common} />
      </div>
      <div>
        <h3 className="chart-title"><Term id="monitoring">네트워크</Term></h3>
        <TimeSeriesChart data={s.aligned(['rx', 'tx'])} series={NET} formatY={fmtBps} {...common} />
      </div>
      {CUSTOM_KEYS.slice(0, n).map((k, i) => (
        <div key={k}>
          <h3 className="chart-title"><Term id="custom-monitor">사용자 지표 {i + 1}</Term></h3>
          <TimeSeriesChart data={s.aligned([k])} series={[{ label: `custom ${i + 1}`, color: '--series-3' }]} formatY={(v) => String(Math.round(v))} {...common} />
        </div>
      ))}
    </div>
  )
}
