import { useMemo, useState } from 'react'
import { Button, Card, TimeSeriesChart, type ChartSeries } from '@/shared/ui'
import { fmtClock, fmtCompact, fmtInt, fmtMs } from '@/shared/lib'
import type { TickSeries } from '../model/tick-series'
import './test-run.css'

const LAT: ChartSeries[] = [
  { label: 'p50', color: '--series-1' },
  { label: 'p95', color: '--series-2' },
  { label: 'p99', color: '--series-3' },
]
const RPS: ChartSeries[] = [{ label: 'TPS', color: '--series-1', fill: true }]
const ERR: ChartSeries[] = [
  { label: '에러/초', color: '--critical' },
  { label: '실패한 check/초', color: '--series-2', dash: [4, 4] },
]
const VU: ChartSeries[] = [
  { label: '활성 vuser', color: '--series-1', fill: true },
  { label: '목표', color: '--text-3', dash: [4, 4] },
]

const fmtRate = (v: number) => fmtCompact(v)
const fmtCount = (v: number) => fmtInt(v)

/**
 * TPS, 지연 백분위, 에러, vuser 를 각각 별도 축의 차트로 보여줍니다(이중 축 없음).
 * 커서는 네 차트가 함께 움직이고, 드래그로 확대, 더블클릭으로 전체 보기.
 */
export function TimelineCharts({ series, version, syncKey }: { series: TickSeries; version: number; syncKey: string }) {
  const [table, setTable] = useState(false)
  // 열 배열은 series 안에서 제자리로 늘어나므로, series 가 같으면 묶음도 그대로 재사용
  const d = useMemo(
    () => ({
      rps: series.aligned(['rps']),
      lat: series.aligned(['p50', 'p95', 'p99']),
      err: series.aligned(['errors', 'failedChecks']),
      vu: series.aligned(['active', 'target']),
    }),
    [series],
  )

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
        <Button size="sm" variant="ghost" onClick={() => setTable((v) => !v)} aria-pressed={table}>
          {table ? '차트로 보기' : '표로 보기'}
        </Button>
      </div>
      {table ? (
        <Card>
          <TickTable series={series} />
        </Card>
      ) : (
        <div className="timeline-charts">
          <Card title="처리량 (TPS)" sub="초당 완료된 요청">
            <TimeSeriesChart data={d.rps} version={version} series={RPS} formatY={fmtRate} formatX={fmtClock} syncKey={syncKey} />
          </Card>
          <Card title="응답 시간 백분위" sub="1초 구간별 p50 / p95 / p99">
            <TimeSeriesChart data={d.lat} version={version} series={LAT} formatY={fmtMs} formatX={fmtClock} syncKey={syncKey} />
          </Card>
          <Card title="에러" sub="초당 실패한 요청과 check">
            <TimeSeriesChart data={d.err} version={version} series={ERR} integer formatY={fmtCount} formatX={fmtClock} syncKey={syncKey} />
          </Card>
          <Card title="가상 사용자" sub="활성 vuser 와 목표">
            <TimeSeriesChart data={d.vu} version={version} series={VU} integer formatY={fmtCount} formatX={fmtClock} syncKey={syncKey} />
          </Card>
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
      {step > 1 && <p className="card__sub">{n}개 구간 중 {step}초마다 하나씩 표시합니다. 전체는 JSON 내보내기로 받을 수 있습니다.</p>}
      <table className="table">
        <thead>
          <tr>
            <th>경과</th>
            <th className="num">TPS</th>
            <th className="num">p50</th>
            <th className="num">p95</th>
            <th className="num">p99</th>
            <th className="num">에러/초</th>
            <th className="num">실패 check</th>
            <th className="num">활성 vuser</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => (
            <tr key={i}>
              <td>{fmtClock(series.x[i])}</td>
              <td className="num">{fmtInt(c.rps[i])}</td>
              <td className="num">{fmtMs(c.p50[i])}</td>
              <td className="num">{fmtMs(c.p95[i])}</td>
              <td className="num">{fmtMs(c.p99[i])}</td>
              <td className="num">{fmtInt(c.errors[i])}</td>
              <td className="num">{fmtInt(c.failedChecks[i])}</td>
              <td className="num">{fmtInt(c.active[i])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
