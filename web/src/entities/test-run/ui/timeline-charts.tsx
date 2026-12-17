import { useMemo, useState } from 'react'
import { Button, Card, TimeSeriesChart, type ChartSeries, Term } from '@/shared/ui'
import { fmtBytes, fmtClock, fmtCompact, fmtInt, fmtMs } from '@/shared/lib'
import type { TickSeries } from '../model/tick-series'
import './test-run.css'

const S = {
  tps: [
    { label: 'TPS', color: '--series-1', fill: true },
    { label: '성공/초', color: '--series-3', dash: [4, 4] },
  ],
  mtt: [{ label: '평균 응답 시간', color: '--series-1' }],
  mttfb: [{ label: 'MTTFB', color: '--series-2' }],
  pct: [
    { label: 'p50', color: '--series-1' },
    { label: 'p95', color: '--series-2' },
    { label: 'p99', color: '--series-3' },
  ],
  err: [
    { label: '에러/초', color: '--critical' },
    { label: '실패한 check/초', color: '--series-2', dash: [4, 4] },
  ],
  vu: [
    { label: '활성 vuser', color: '--series-1', fill: true },
    { label: '목표', color: '--text-3', dash: [4, 4] },
  ],
  bps: [{ label: '응답 바이트/초', color: '--series-1', fill: true }],
} satisfies Record<string, ChartSeries[]>

const fmtBps = (v: number) => `${fmtBytes(v)}/s`

/**
 * nGrinder 리포트의 TPS, 평균 응답 시간(MTT), MTTFB, 에러, vuser 차트에
 * 응답 시간 백분위와 응답 바이트를 더했습니다. 차트마다 축은 하나, 커서는 함께 움직이고,
 * 드래그로 확대, 더블클릭으로 전체 보기.
 */
export function TimelineCharts({ series, version, syncKey }: { series: TickSeries; version: number; syncKey: string }) {
  const [table, setTable] = useState(false)
  // 처음에는 판단에 꼭 필요한 4개(TPS, 응답 시간 백분위, 에러, vuser)만. 나머지는 펼쳐서 봄
  const [all, setAll] = useState(false)
  // 열 배열은 series 안에서 제자리로 늘어나므로, series 가 같으면 묶음도 그대로 재사용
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
        <h2 className="section-head">시간에 따른 변화</h2>
        {!table && (
          <Button size="sm" variant="ghost" onClick={() => setAll((v) => !v)} aria-expanded={all}>
            {all ? '주요 차트 4개만' : '차트 7개 모두 보기'}
          </Button>
        )}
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
          <Card title={<Term id="tps">TPS</Term>} sub="초당 완료된 요청과 그중 성공">
            <TimeSeriesChart data={d.tps} series={S.tps} formatY={fmtCompact} {...common} />
          </Card>
          <Card title={<>응답 시간 <Term id="percentile">백분위</Term></>} sub={<><Term id="p50">p50</Term> / <Term id="p95">p95</Term> / <Term id="p99">p99</Term></>}>
            <TimeSeriesChart data={d.pct} series={S.pct} formatY={fmtMs} {...common} />
          </Card>
          <Card title={<Term id="error-rate">에러</Term>} sub={<>초당 실패한 요청과 <Term id="check">check</Term></>}>
            <TimeSeriesChart data={d.err} series={S.err} formatY={fmtInt} integer {...common} />
          </Card>
          <Card title={<Term id="vuser">가상 사용자</Term>} sub={<>활성 vuser 와 목표 (<Term id="ramp-up">램프업</Term>)</>}>
            <TimeSeriesChart data={d.vu} series={S.vu} formatY={fmtInt} integer {...common} />
          </Card>
          {all && (
            <>
            <Card title={<Term id="mtt">평균 응답 시간 (MTT)</Term>} sub="구간별 평균">
              <TimeSeriesChart data={d.mtt} series={S.mtt} formatY={fmtMs} {...common} />
            </Card>
            <Card title={<Term id="mttfb">첫 바이트까지 시간 (MTTFB)</Term>} sub="구간별 평균">
              <TimeSeriesChart data={d.mttfb} series={S.mttfb} formatY={fmtMs} {...common} />
            </Card>
            <Card title={<Term id="bandwidth">응답 바이트</Term>} sub="초당 받은 응답 크기">
              <TimeSeriesChart data={d.bps} series={S.bps} formatY={fmtBps} {...common} />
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
      {step > 1 && <p className="card__sub">{n}개 구간 중 {step}개마다 하나씩 표시합니다. 전체는 CSV 로 받을 수 있습니다.</p>}
      <table className="table">
        <thead>
          <tr>
            <th>경과</th>
            <th className="num">TPS</th>
            <th className="num">MTT</th>
            <th className="num">MTTFB</th>
            <th className="num">p50</th>
            <th className="num">p95</th>
            <th className="num">p99</th>
            <th className="num">에러/초</th>
            <th className="num">실패 check/초</th>
            <th className="num">활성 vuser</th>
            <th className="num">응답 바이트/초</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => (
            <tr key={i}>
              <td>{fmtClock(series.x[i])}</td>
              <td className="num">{fmtInt(c.rps[i])}</td>
              <td className="num">{fmtMs(c.mean[i])}</td>
              <td className="num">{fmtMs(c.mttfb[i])}</td>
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
