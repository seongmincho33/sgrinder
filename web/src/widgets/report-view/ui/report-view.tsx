import { useMemo } from 'react'
import { seriesFromTimeline, TimelineCharts } from '@/entities/test-run'
import type { LatencySummary, Report } from '@/shared/api'
import { Alert, Card, Stat } from '@/shared/ui'
import { fmtBytes, fmtClock, fmtCompact, fmtDateTime, fmtInt, fmtMs, fmtPct, ratio } from '@/shared/lib'
import './report-view.css'

const END_REASON: Record<string, string> = {
  duration: '설정한 시간이 끝나서 종료',
  iterations: '반복 횟수를 모두 채워서 종료',
  interrupted: '사용자가 중지',
}

export function ReportView({ report: r, testId }: { report: Report; testId: string }) {
  const series = useMemo(() => seriesFromTimeline(r.timeline), [r])
  const t = r.total
  const errRate = ratio(t.errors, t.count)
  const checks = Object.entries(r.checks)
  const scriptErrors = Object.entries(r.script_errors).sort((a, b) => b[1] - a[1])
  const requests = Object.entries(r.requests).sort((a, b) => b[1].count - a[1].count)

  return (
    <div className="report">
      <p className="report__meta">
        {fmtDateTime(r.started_at_unix_ms)} 시작 · {fmtClock(r.duration_secs)} 동안 · {END_REASON[r.end_reason] ?? r.end_reason} · 반복{' '}
        {fmtInt(r.iterations)}회
      </p>
      {r.hard_stopped && (
        <Alert>일부 반복이 graceful_stop({r.options.graceful_stop}) 안에 끝나지 않아 강제로 끊겼습니다. 마지막 구간 수치는 조금 적게 잡혔을 수 있습니다.</Alert>
      )}

      <div className="report__stats">
        <Card>
          <Stat label="총 요청" value={fmtCompact(t.count)} hint={`전송 ${fmtBytes(t.bytes)}`} />
        </Card>
        <Card>
          <Stat label="평균 TPS" value={fmtCompact(r.rps)} hint={`vuser ${fmtInt(r.options.vusers)}명`} />
        </Card>
        <Card>
          <Stat label="에러율" value={fmtPct(errRate)} tone={errRate >= 0.01 ? 'critical' : undefined} hint={`${fmtInt(t.errors)}건`} />
        </Card>
        <Card>
          <Stat label="p50" value={fmtMs(t.p50_ms)} hint={`평균 ${fmtMs(t.mean_ms)}`} />
        </Card>
        <Card>
          <Stat label="p95" value={fmtMs(t.p95_ms)} hint={`p90 ${fmtMs(t.p90_ms)}`} />
        </Card>
        <Card>
          <Stat label="p99" value={fmtMs(t.p99_ms)} hint={`최대 ${fmtMs(t.max_ms)}`} />
        </Card>
      </div>

      <TimelineCharts series={series} version={series.version} syncKey={`report-${testId}`} />

      <Card title="요청별 통계" sub="백분위는 요청별 HDR 히스토그램을 병합해서 계산">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>요청</th>
                <th className="num">횟수</th>
                <th className="num">TPS</th>
                <th className="num">에러율</th>
                <th className="num">평균</th>
                <th className="num">최소</th>
                <th className="num">p50</th>
                <th className="num">p90</th>
                <th className="num">p95</th>
                <th className="num">p99</th>
                <th className="num">최대</th>
              </tr>
            </thead>
            <tbody>
              {requests.map(([name, m]) => (
                <Row key={name} name={name} m={m} secs={r.duration_secs} />
              ))}
              <Row name="전체" m={t} secs={r.duration_secs} strong />
            </tbody>
          </table>
        </div>
      </Card>

      <div className="report__grid">
        <Card title="HTTP 상태 코드">
          <CountTable rows={Object.entries(t.statuses)} total={t.count} empty="응답 없음" />
        </Card>
        <Card title="에러 종류">
          <CountTable rows={Object.entries(t.error_kinds)} total={t.count} empty="에러 없음" critical />
        </Card>
      </div>

      {checks.length > 0 && (
        <Card title="Check">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>이름</th>
                  <th className="num">통과</th>
                  <th className="num">실패</th>
                  <th className="num">통과율</th>
                </tr>
              </thead>
              <tbody>
                {checks.map(([name, c]) => {
                  const rate = ratio(c.passes, c.passes + c.fails)
                  return (
                    <tr key={name}>
                      <td>{name}</td>
                      <td className="num">{fmtInt(c.passes)}</td>
                      <td className="num">{fmtInt(c.fails)}</td>
                      <td className="num" style={rate < 1 ? { color: 'var(--critical-text)' } : undefined}>
                        {fmtPct(rate)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {scriptErrors.length > 0 && (
        <Card title="스크립트 에러">
          <table className="table">
            <tbody>
              {scriptErrors.map(([msg, n]) => (
                <tr key={msg}>
                  <td className="mono" style={{ color: 'var(--critical-text)' }}>
                    {msg}
                  </td>
                  <td className="num">{fmtInt(n)}회</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Card title="실행 옵션">
        <dl className="report__options">
          {Object.entries(r.options).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v === null ? '-' : String(v)}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  )
}

function Row({ name, m, secs, strong }: { name: string; m: LatencySummary; secs: number; strong?: boolean }) {
  const e = ratio(m.errors, m.count)
  return (
    <tr style={strong ? { fontWeight: 600 } : undefined}>
      <td>{name}</td>
      <td className="num">{fmtInt(m.count)}</td>
      <td className="num">{fmtCompact(secs ? m.count / secs : 0)}</td>
      <td className="num" style={e >= 0.01 ? { color: 'var(--critical-text)' } : undefined}>
        {fmtPct(e)}
      </td>
      <td className="num">{fmtMs(m.mean_ms)}</td>
      <td className="num">{fmtMs(m.min_ms)}</td>
      <td className="num">{fmtMs(m.p50_ms)}</td>
      <td className="num">{fmtMs(m.p90_ms)}</td>
      <td className="num">{fmtMs(m.p95_ms)}</td>
      <td className="num">{fmtMs(m.p99_ms)}</td>
      <td className="num">{fmtMs(m.max_ms)}</td>
    </tr>
  )
}

/** 막대는 값의 비율을 보조로 보여줄 뿐이고, 숫자와 이름이 항상 함께 있습니다. */
function CountTable({ rows, total, empty, critical }: { rows: [string, number][]; total: number; empty: string; critical?: boolean }) {
  if (!rows.length) return <p className="card__sub">{empty}</p>
  const sorted = [...rows].sort((a, b) => b[1] - a[1])
  const max = sorted[0][1]
  return (
    <table className="table">
      <tbody>
        {sorted.map(([k, v]) => {
          const bad = critical || Number(k) >= 400
          return (
            <tr key={k}>
              <td style={{ width: 90 }}>{k}</td>
              <td>
                <div className="report__bar">
                  <div style={{ width: `${(v / max) * 100}%`, background: bad ? 'var(--critical)' : 'var(--series-1)' }} />
                </div>
              </td>
              <td className="num">{fmtInt(v)}</td>
              <td className="num" style={{ width: 70 }}>
                {fmtPct(ratio(v, total))}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
