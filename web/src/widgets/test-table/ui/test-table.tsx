import { Link } from 'react-router'
import { StatusBadge, useTestList } from '@/entities/test-run'
import { Alert, Empty } from '@/shared/ui'
import { fmtClock, fmtCompact, fmtDateTime, fmtMs, fmtPct, ratio } from '@/shared/lib'

export function TestTable() {
  const { data, error, isPending } = useTestList()
  if (error) return <Alert tone="critical">목록을 불러오지 못했습니다: {error.message}</Alert>
  if (isPending) return <Empty>불러오는 중…</Empty>
  if (!data.length)
    return (
      <Empty>
        아직 테스트가 없습니다. <Link to="/tests/new">새 테스트</Link>를 만들어 보세요.
      </Empty>
    )
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>이름</th>
            <th>상태</th>
            <th>시작</th>
            <th className="num">vuser</th>
            <th className="num">시간</th>
            <th className="num">평균 TPS</th>
            <th className="num">요청</th>
            <th className="num">에러율</th>
            <th className="num">p95</th>
            <th className="num">p99</th>
          </tr>
        </thead>
        <tbody>
          {data.map((t) => {
            const s = t.summary
            const errRate = s ? ratio(s.errors, s.requests) : 0
            return (
              <tr key={t.id}>
                <td>
                  <Link to={`/tests/${t.id}`}>{t.name}</Link>
                </td>
                <td>
                  <StatusBadge status={t.status} />
                </td>
                <td>{fmtDateTime(t.created_at_unix_ms)}</td>
                <td className="num">{t.options.vusers}</td>
                <td className="num">{s ? fmtClock(s.duration_secs) : '-'}</td>
                <td className="num">{s ? fmtCompact(s.rps) : '-'}</td>
                <td className="num">{s ? fmtCompact(s.requests) : '-'}</td>
                <td className="num" style={errRate >= 0.01 ? { color: 'var(--critical-text)' } : undefined}>
                  {s ? fmtPct(errRate) : '-'}
                </td>
                <td className="num">{s ? fmtMs(s.p95_ms) : '-'}</td>
                <td className="num">{s ? fmtMs(s.p99_ms) : '-'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
