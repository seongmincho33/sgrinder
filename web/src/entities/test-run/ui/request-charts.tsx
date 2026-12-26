import { useMemo, useState } from 'react'
import { tr, tx } from '@/shared/i18n'
import { Card, TimeSeriesChart, type ChartSeries, Term } from '@/shared/ui'
import { fmtBytes, fmtClock, fmtCompact, fmtInt, fmtMs } from '@/shared/lib'
import type { RequestSeries } from '../model/tick-series'

const TPS: ChartSeries[] = [{ label: 'TPS', color: '--series-1', fill: true }]
const LAT: ChartSeries[] = [
  { label: 'MTT', color: '--series-1' },
  { label: 'MTTFB', color: '--series-2' },
]
const ERR: ChartSeries[] = [{ label: tx('testRun.errorsS'), color: '--critical' }]
const BPS: ChartSeries[] = [{ label: tx('testRun.responseBytesS'), color: '--series-1', fill: true }]

/** Charts per test (request name), as in nGrinder's report. */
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
      title={<>{tr('testRun.chartsBy', { term: <Term id="request">{tx('common.request')}</Term> })}</>}
      sub={tx('testRun.oneSetPerRequestName')}
      actions={
        <select className="input" data-ui="request-pick" value={name} onChange={(e) => setPicked(e.target.value)} aria-label={tx('testRun.chooseARequest')}>
          {names.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      }
    >
      <div className="timeline-charts">
        <div>
          <h3 className="chart-title"><Term id="tps">TPS</Term></h3>
          <TimeSeriesChart data-ui="chart-request-tps" data={d.tps} series={TPS} formatY={fmtCompact} height={180} {...common} />
        </div>
        <div>
          <h3 className="chart-title"><Term id="mtt">MTT</Term> / <Term id="mttfb">MTTFB</Term></h3>
          <TimeSeriesChart data-ui="chart-request-latency" data={d.lat} series={LAT} formatY={fmtMs} height={180} {...common} />
        </div>
        <div>
          <h3 className="chart-title"><Term id="error-rate">{tx('common.errors')}</Term></h3>
          <TimeSeriesChart data-ui="chart-request-errors" data={d.err} series={ERR} formatY={fmtInt} integer height={180} {...common} />
        </div>
        <div>
          <h3 className="chart-title"><Term id="bandwidth">{tx('testRun.responseBytes')}</Term></h3>
          <TimeSeriesChart data-ui="chart-request-bytes" data={d.bps} series={BPS} formatY={(v) => `${fmtBytes(v)}/s`} height={180} {...common} />
        </div>
      </div>
    </Card>
  )
}
