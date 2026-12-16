import { TimelineCharts, type LiveState, type TickSeries } from '@/entities/test-run'
import { Alert, Card, Stat } from '@/shared/ui'
import { fmtClock, fmtCompact, fmtInt, fmtMs, fmtPct, ratio } from '@/shared/lib'
import { parseDurationSecs } from '../lib/duration'
import './live-dashboard.css'

/** 실행 중인 테스트: 현재 값 타일 + 실시간 차트 + 새 스크립트 에러. */
export function LiveDashboard({ live, series }: { live: LiveState; series: TickSeries }) {
  const t = live.latest
  const o = live.test?.options
  const total = o ? parseDurationSecs(o.duration) : 0
  const elapsed = t?.elapsed_secs ?? 0
  const errRate = ratio(live.totals.errors, live.totals.requests)
  const intervalErr = t ? ratio(t.errors, t.requests) : 0

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {live.connection !== 'open' && live.status !== 'finished' && (
        <Alert>{live.connection === 'connecting' ? '실시간 스트림에 연결하는 중…' : '연결이 끊겼습니다. 다시 연결하는 중…'}</Alert>
      )}
      {live.status === 'stopping' && (
        <Alert>새 반복을 멈췄습니다. 진행 중인 요청을 graceful_stop({o?.graceful_stop}) 동안 기다린 뒤 끝냅니다.</Alert>
      )}

      <div className="live-stats">
        <Card>
          <Stat label="현재 TPS" value={t ? fmtCompact(t.rps) : '-'} hint={`누적 요청 ${fmtCompact(live.totals.requests)}`} />
        </Card>
        <Card>
          <Stat label="현재 p95" value={t ? fmtMs(t.p95_ms) : '-'} hint={t ? `p50 ${fmtMs(t.p50_ms)} · p99 ${fmtMs(t.p99_ms)}` : ' '} />
        </Card>
        <Card>
          <Stat
            label="에러율 (누적)"
            value={fmtPct(errRate)}
            tone={errRate >= 0.01 ? 'critical' : undefined}
            hint={`지금 ${fmtPct(intervalErr)} · 에러 ${fmtInt(live.totals.errors)}건`}
          />
        </Card>
        <Card>
          <Stat label="활성 vuser" value={t ? `${fmtInt(t.active_vusers)} / ${fmtInt(t.target_vusers)}` : '-'} hint={`실패한 check ${fmtInt(live.totals.failedChecks)}`} />
        </Card>
        <Card>
          <Stat
            label="경과"
            value={fmtClock(elapsed)}
            hint={total > 0 ? `${fmtClock(total)} 중 ${Math.min(100, Math.round((elapsed / total) * 100))}%` : o?.iterations ? `vuser당 ${o.iterations}회` : ' '}
          />
          {total > 0 && (
            <div className="live-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={elapsed}>
              <div style={{ width: `${Math.min(100, (elapsed / total) * 100)}%` }} />
            </div>
          )}
        </Card>
      </div>

      {live.scriptErrors.length > 0 && (
        <Card title="스크립트 에러" sub="실행 중 처음 나타난 에러. 테스트는 계속 돕니다.">
          <ul className="live-errors">
            {live.scriptErrors.map((e, i) => (
              <li key={i}>
                <span>{fmtClock(e.at)}</span>
                <code>{e.message}</code>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <TimelineCharts series={series} version={live.version} syncKey={`live-${live.test?.id}`} />
    </div>
  )
}
