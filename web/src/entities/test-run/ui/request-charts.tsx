import { useMemo, useState } from 'react'
import { Card, TimeSeriesChart, type ChartSeries } from '@/shared/ui'
import { fmtBytes, fmtClock, fmtCompact, fmtInt, fmtMs } from '@/shared/lib'
import type { RequestSeries } from '../model/tick-series'

const TPS: ChartSeries[] = [{ label: 'TPS', color: '--series-1', fill: true }]
const LAT: ChartSeries[] = [
  { label: 'MTT', color: '--series-1' },
  { label: 'MTTFB', color: '--series-2' },
]
const ERR: ChartSeries[] = [{ label: '에러/초', color: '--critical' }]
const BPS: ChartSeries[] = [{ label: '응답 바이트/초', color: '--series-1', fill: true }]

/** nGrinder 리포트의 테스트별(요청 이름별) 차트. */
export function RequestCharts({
  perRequest,
  version,
  syncKey,
}: {
  perRequest: Map<string, RequestSeries>
  version: number
  syncKey: string
}) {
  const names = [...perRequest.keys()]
  const [picked, setPicked] = useState<string | null>(null)
  const name = picked && perRequest.has(picked) ? picked : names[0]
  const s = name ? perRequest.get(name) : undefined
  const d = useMemo(
    () =>
      s && {
        tps: s.aligned(['rps']),
        lat: s.aligned(['mean', 'mttfb']),
        err: s.aligned(['errors']),
        bps: s.aligned(['bps']),
      },
    [s],
  )
  if (!names.length || !d) return null
  const common = { version, formatX: fmtClock, syncKey: `${syncKey}-req` }
  return (
    <Card
      title="요청별 차트"
      sub="스크립트의 요청 이름(nGrinder 의 test)마다"
      actions={
        <select className="input" value={name} onChange={(e) => setPicked(e.target.value)} aria-label="요청 선택">
          {names.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      }
    >
      <div className="timeline-charts">
        <div>
          <h4 className="chart-title">TPS</h4>
          <TimeSeriesChart data={d.tps} series={TPS} formatY={fmtCompact} height={180} {...common} />
        </div>
        <div>
          <h4 className="chart-title">MTT / MTTFB</h4>
          <TimeSeriesChart data={d.lat} series={LAT} formatY={fmtMs} height={180} {...common} />
        </div>
        <div>
          <h4 className="chart-title">에러</h4>
          <TimeSeriesChart data={d.err} series={ERR} formatY={fmtInt} integer height={180} {...common} />
        </div>
        <div>
          <h4 className="chart-title">응답 바이트</h4>
          <TimeSeriesChart data={d.bps} series={BPS} formatY={(v) => `${fmtBytes(v)}/s`} height={180} {...common} />
        </div>
      </div>
    </Card>
  )
}
