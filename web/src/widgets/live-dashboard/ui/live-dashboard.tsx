import { useState } from 'react'
import {
  LogList,
  RequestCharts,
  rowsFromAccum,
  rowsFromLatest,
  SamplingTable,
  TimelineCharts,
  type LiveState,
  type RequestSeries,
  type TickSeries,
} from '@/entities/test-run'
import { MonitorCharts, MonitorTable } from '@/entities/monitor'
import { Alert, Card, Stat, Term } from '@/shared/ui'
import { fmtClock, fmtCompact, fmtInt, fmtMs, fmtPct, parseDurationSecs, ratio } from '@/shared/lib'
import './live-dashboard.css'

/**
 * 실행 중인 테스트. nGrinder 실행 화면의 요약(vuser, TPS, Peak TPS, MTT, 성공/에러, 진행),
 * 샘플링 표(최근 구간/누적), 에이전트·대상 서버 상태, 진행 로그를 모두 보여줍니다.
 */
export function LiveDashboard({
  live,
  series,
  perRequest,
}: {
  live: LiveState
  series: TickSeries
  perRequest: Map<string, RequestSeries>
}) {
  const [mode, setMode] = useState<'latest' | 'accum'>('latest')
  const t = live.latest
  const test = live.test
  const c = test?.config
  const total = c?.threshold === 'duration' ? parseDurationSecs(c.duration) : 0
  const elapsed = t?.elapsed_secs ?? 0
  const tt = live.totals
  const errRate = ratio(tt.errors, tt.requests)
  const dt = series.length > 1 ? series.x[series.length - 1] - series.x[series.length - 2] : 1
  const rows = mode === 'latest' ? (t ? rowsFromLatest(t.per_request ?? {}, dt) : []) : rowsFromAccum(live.accum, elapsed)
  const agents = live.monitors.filter((m) => m.kind === 'agent')
  const targets = live.monitors.filter((m) => m.kind === 'target')
  const syncKey = `live-${test?.id}`

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {live.connection !== 'open' && (
        <Alert>{live.connection === 'connecting' ? '실시간 스트림에 연결하는 중…' : '연결이 끊겼습니다. 다시 연결하는 중…'}</Alert>
      )}
      {live.status === 'stopping' && (
        <Alert>새 반복을 멈췄습니다. 진행 중인 요청을 <Term id="graceful-stop">graceful stop</Term>({c?.graceful_stop}) 동안 기다린 뒤 끝냅니다.</Alert>
      )}

      <div className="live-stats">
        <Card>
          <Stat
            label={<Term id="vuser">vuser</Term>}
            value={t ? `${fmtInt(t.active_vusers)} / ${fmtInt(t.target_vusers)}` : '-'}
            hint={c ? `에이전트 ${c.agents}대 × ${c.vusers_per_agent}명` : ' '}
          />
        </Card>
        <Card>
          <Stat label={<Term id="tps">TPS</Term>} value={t ? fmtCompact(t.rps) : '-'} hint={`Peak ${fmtCompact(tt.peakRps)}`} />
        </Card>
        <Card>
          <Stat
            label={<Term id="mtt">평균 응답 시간 (MTT)</Term>}
            value={t ? fmtMs(t.mean_ms) : '-'}
            hint={t ? `MTTFB ${fmtMs(t.mttfb_ms)} · p95 ${fmtMs(t.p95_ms)}` : ' '}
          />
        </Card>
        <Card>
          <Stat label={<>성공한 <Term id="request">요청</Term></>} value={fmtCompact(tt.requests - tt.errors)} hint={`전체 ${fmtCompact(tt.requests)}건`} />
        </Card>
        <Card>
          <Stat
            label={<Term id="error-rate">에러</Term>}
            value={fmtCompact(tt.errors)}
            tone={errRate >= 0.01 ? 'critical' : undefined}
            hint={`누적 ${fmtPct(errRate)} · 지금 ${fmtPct(t ? ratio(t.errors, t.requests) : 0)}`}
          />
        </Card>
        <Card>
          <Stat
            label={<Term id="threshold">경과</Term>}
            value={fmtClock(elapsed)}
            hint={
              total > 0
                ? `${fmtClock(total)} 중 ${Math.min(100, Math.round((elapsed / total) * 100))}%`
                : c?.iterations
                  ? `vuser당 ${c.iterations}회`
                  : ' '
            }
          />
          {total > 0 && (
            <div className="live-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={elapsed}>
              <div style={{ width: `${Math.min(100, (elapsed / total) * 100)}%` }} />
            </div>
          )}
        </Card>
      </div>

      <Card
        title={<><Term id="request">요청</Term>별 통계</>}
        sub={mode === 'latest' ? '가장 최근 샘플 구간' : '시작부터 지금까지'}
        actions={
          <span className="toolbar">
            <button type="button" className="chip" aria-pressed={mode === 'latest'} onClick={() => setMode('latest')}>
              최근 구간
            </button>
            <button type="button" className="chip" aria-pressed={mode === 'accum'} onClick={() => setMode('accum')}>
              누적
            </button>
          </span>
        }
      >
        <SamplingTable rows={rows} />
      </Card>

      {live.scriptErrors.length > 0 && (
        <Card title={<Term id="script-error">스크립트 에러</Term>} sub="실행 중 처음 나타난 에러. 테스트는 계속 돕니다.">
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

      <TimelineCharts series={series} version={live.version} syncKey={syncKey} />
      <RequestCharts perRequest={perRequest} version={live.version} syncKey={syncKey} />

      <div className="grid-2">
        <Card title={<><Term id="agent">에이전트</Term> 상태</>}>
          <MonitorTable monitors={agents} empty="에이전트 정보를 기다리는 중" />
        </Card>
        <Card title={<><Term id="target-host">대상 서버</Term> 상태</>}>
          <MonitorTable monitors={targets} empty="설정한 대상 호스트가 없습니다" />
        </Card>
      </div>
      {targets.map((m) => (
        <Card key={m.name} title={`대상 서버: ${m.name}`}>
          <MonitorCharts samples={m.samples} syncKey={syncKey} />
        </Card>
      ))}

      <Card title="진행 로그">
        <LogList logs={live.logs} follow />
      </Card>
    </div>
  )
}
