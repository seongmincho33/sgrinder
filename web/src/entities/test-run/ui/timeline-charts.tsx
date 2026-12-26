import { useMemo, useState } from 'react'
import { tr, tx } from '@/shared/i18n'
import { Button, Card, TimeSeriesChart, type ChartSeries, Term } from '@/shared/ui'
import { fmtBytes, fmtClock, fmtCompact, fmtInt, fmtMs, fmtTtfb } from '@/shared/lib'
import type { TickSeries } from '../model/tick-series'
import './test-run.css'

const S = {
  tps: [
    { label: 'TPS', color: '--series-1', fill: true },
    { label: tx('testRun.successfulS'), color: '--series-3', dash: [4, 4] },
  ],
  mtt: [{ label: tx('testRun.averageResponseTime'), color: '--series-1' }],
  mttfb: [{ label: 'MTTFB', color: '--series-2' }],
  pct: [
    { label: 'p50', color: '--series-1' },
    { label: 'p95', color: '--series-2' },
    { label: 'p99', color: '--series-3' },
  ],
  err: [
    { label: tx('testRun.errorsS'), color: '--critical' },
    { label: tx('testRun.failedChecksS'), color: '--series-2', dash: [4, 4] },
  ],
  vu: [
    { label: tx('common.activeVusers'), color: '--series-1', fill: true },
    { label: tx('testRun.target'), color: '--text-3', dash: [4, 4] },
  ],
  bps: [{ label: tx('testRun.responseBytesS'), color: '--series-1', fill: true }],
} satisfies Record<string, ChartSeries[]>

const fmtBps = (v: number) => `${fmtBytes(v)}/s`

/**
 * Charts of nGrinder's report (TPS, mean response time (MTT), MTTFB, errors, vusers),
 * plus response time percentiles and response bytes. Each chart has one axis, the cursors move together,
 * dragging zooms in, and a double click shows everything.
 */
export function TimelineCharts({ series, version, syncKey }: { series: TickSeries; version: number; syncKey: string }) {
  const [table, setTable] = useState(false)
  // At first only the 4 needed for a decision (TPS, response time percentiles, errors, vusers). The rest can be expanded
  const [all, setAll] = useState(false)
  // Column arrays grow in place inside series, so while series is the same the groups are reused as well
  const d = useMemo(
    () => ({
      tps: series.aligned(['rps', 'success']),
      mtt: series.aligned(['mean']),
      mttfb: series.aligned(['mttfb']),
      pct: series.aligned(['p50', 'p95', 'p99']),
      err: series.aligned(['errors', 'failedChecks']),
      vu: series.aligned(['active', 'target']),
      bps: series.aligned(['bps']),
    }),
    [series],
  )
  const common = { version, formatX: fmtClock, syncKey }

  return (
    <div>
      <div className="timeline-charts__bar">
        <h2 className="section-head">{tx('testRun.overTime')}</h2>
        {!table && (
          <Button size="sm" variant="ghost" data-ui="charts-show-all" data-ui-press onClick={() => setAll((v) => !v)} aria-expanded={all}>
            {all ? tx('testRun.showOnlyThe4Main') : tx('testRun.showAll7Charts')}
          </Button>
        )}
        <Button size="sm" variant="ghost" data-ui="charts-as-table" data-ui-press onClick={() => setTable((v) => !v)} aria-pressed={table}>
          {table ? tx('testRun.viewAsCharts') : tx('testRun.viewAsTable')}
        </Button>
      </div>
      {table ? (
        <Card>
          <TickTable series={series} />
        </Card>
      ) : (
        <div className="timeline-charts">
          <Card title={<Term id="tps">TPS</Term>} sub={tx('testRun.completedRequestsPerSecondAnd')}>
            <TimeSeriesChart data-ui="chart-tps" data={d.tps} series={S.tps} formatY={fmtCompact} {...common} />
          </Card>
          <Card title={<>{tr('testRun.responseTime', { term: <Term id="percentile">{tx('testRun.percentiles')}</Term> })}</>} sub={<><Term id="p50">p50</Term> / <Term id="p95">p95</Term> / <Term id="p99">p99</Term></>}>
            <TimeSeriesChart data-ui="chart-latency" data={d.pct} series={S.pct} formatY={fmtMs} {...common} />
          </Card>
          <Card title={<Term id="error-rate">{tx('common.errors')}</Term>} sub={<>{tr('testRun.failedRequestsPerSecondAnd', { term: <Term id="check">check</Term> })}</>}>
            <TimeSeriesChart data-ui="chart-errors" data={d.err} series={S.err} formatY={fmtInt} integer {...common} />
          </Card>
          <Card title={<Term id="vuser">{tx('testRun.virtualUsers')}</Term>} sub={<>{tr('testRun.activeVusersAndTarget', { term: <Term id="ramp-up">{tx('testRun.rampUp')}</Term> })}</>}>
            <TimeSeriesChart data-ui="chart-vusers" data={d.vu} series={S.vu} formatY={fmtInt} integer {...common} />
          </Card>
          {all && (
            <>
            <Card title={<Term id="mtt">{tx('common.averageResponseTimeMtt')}</Term>} sub={tx('testRun.averagePerInterval')}>
              <TimeSeriesChart data-ui="chart-mean" data={d.mtt} series={S.mtt} formatY={fmtMs} {...common} />
            </Card>
            <Card title={<Term id="mttfb">{tx('testRun.timeToFirstByteMttfb')}</Term>} sub={tx('testRun.averagePerInterval')}>
              <TimeSeriesChart data-ui="chart-ttfb" data={d.mttfb} series={S.mttfb} formatY={fmtMs} {...common} />
            </Card>
            <Card title={<Term id="bandwidth">{tx('testRun.responseBytes')}</Term>} sub={tx('testRun.responseSizeReceivedPerSecond')}>
              <TimeSeriesChart data-ui="chart-bytes" data={d.bps} series={S.bps} formatY={fmtBps} {...common} />
            </Card>
            </>
          )}
        </div>
      )}
    </div>
  )
}

const MAX_ROWS = 600

function TickTable({ series }: { series: TickSeries }) {
  const n = series.length
  const step = Math.max(1, Math.ceil(n / MAX_ROWS))
  const rows: number[] = []
  for (let i = 0; i < n; i += step) rows.push(i)
  const c = series.cols
  return (
    <div className="table-wrap timeline-charts__table">
      {step > 1 && <p className="card__sub">{tx('testRun.showingOneOfEveryIntervals', { n, step })}</p>}
      <table className="table">
        <thead>
          <tr>
            <th>{tx('common.elapsed')}</th>
            <th className="num">TPS</th>
            <th className="num">MTT</th>
            <th className="num">MTTFB</th>
            <th className="num">p50</th>
            <th className="num">p95</th>
            <th className="num">p99</th>
            <th className="num">{tx('testRun.errorsS')}</th>
            <th className="num">{tx('testRun.failedChecksS2')}</th>
            <th className="num">{tx('common.activeVusers')}</th>
            <th className="num">{tx('testRun.responseBytesS')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => (
            <tr key={i}>
              <td>{fmtClock(series.x[i])}</td>
              <td className="num">{fmtInt(c.rps[i])}</td>
              <td className="num">{fmtMs(c.mean[i])}</td>
              <td className="num">{fmtTtfb(c.mttfb[i])}</td>
              <td className="num">{fmtMs(c.p50[i])}</td>
              <td className="num">{fmtMs(c.p95[i])}</td>
              <td className="num">{fmtMs(c.p99[i])}</td>
              <td className="num">{fmtInt(c.errors[i])}</td>
              <td className="num">{fmtInt(c.failedChecks[i])}</td>
              <td className="num">{fmtInt(c.active[i])}</td>
              <td className="num">{fmtBps(c.bps[i])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
