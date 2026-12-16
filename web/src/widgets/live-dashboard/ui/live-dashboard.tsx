import { useState } from 'react'
import {
  computeVerdict,
  LogList,
  RequestCharts,
  rowsFromAccum,
  rowsFromLatest,
  SamplingTable,
  TimelineCharts,
  type LiveState,
  type RequestSeries,
  type TickSeries,
  VerdictBanner,
} from '@/entities/test-run'
import { MonitorCharts, MonitorTable } from '@/entities/monitor'
import type { ReactNode } from 'react'
import { Alert, Card, KpiStrip, Term } from '@/shared/ui'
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
  stopButton,
}: {
  live: LiveState
  series: TickSeries
  perRequest: Map<string, RequestSeries>
  /** 실행 바에 고정할 중지 버튼 (features 는 page 에서 넣어 줌) */
  stopButton?: ReactNode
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
  const avgRps = elapsed > 0 ? tt.requests / elapsed : 0
  const verdict = computeVerdict(
    { requests: tt.requests, errors: tt.errors, p95_ms: t?.p95_ms ?? 0, rps: avgRps, checkPasses: 0, checkFails: 0 },
    c?.slo,
  )
  const errBad = verdict.items.some((i) => i.key === 'error-rate' && !i.ok)
  const pct = total > 0 ? Math.min(100, (elapsed / total) * 100) : null

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {live.connection !== 'open' && (
        <Alert>{live.connection === 'connecting' ? '실시간 스트림에 연결하는 중…' : '연결이 끊겼습니다. 다시 연결하는 중…'}</Alert>
      )}
      {live.status === 'stopping' && (
        <Alert>새 반복을 멈췄습니다. 진행 중인 요청을 <Term id="graceful-stop">graceful stop</Term>({c?.graceful_stop}) 동안 기다린 뒤 끝냅니다.</Alert>
      )}

      <div className="run-bar" role="region" aria-label="실행 상태">
        <div className="run-bar__progress">
          <div className="run-bar__clock">
            <strong>{fmtClock(elapsed)}</strong>
            <span>{total > 0 ? `/ ${fmtClock(total)} · 남은 ${fmtClock(Math.max(0, total - elapsed))}` : c?.iterations ? `vuser당 ${c.iterations}회` : ''}</span>
          </div>
          {pct !== null && (
            <div className="live-progress" role="progressbar" aria-label="진행률" aria-valuemin={0} aria-valuemax={total} aria-valuenow={elapsed}>
              <div style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>
        <dl className="run-bar__nums">
          <div>
            <dt><Term id="vuser">vuser</Term></dt>
            <dd>{t ? `${fmtInt(t.active_vusers)} / ${fmtInt(t.target_vusers)}` : '-'}</dd>
          </div>
          <div>
            <dt><Term id="tps">TPS</Term></dt>
            <dd>{t ? fmtCompact(t.rps) : '-'}</dd>
          </div>
          <div>
            <dt><Term id="p95">p95</Term></dt>
            <dd>{t ? fmtMs(t.p95_ms) : '-'}</dd>
          </div>
          <div className={errBad ? 'bad' : undefined}>
            <dt><Term id="error-rate">에러율</Term></dt>
            <dd>{fmtPct(errRate)}</dd>
          </div>
        </dl>
        {stopButton}
      </div>

      <VerdictBanner verdict={verdict} live />

      <KpiStrip
        main={[]}
        more={[
          { label: <>Peak <Term id="tps">TPS</Term></>, value: fmtCompact(tt.peakRps) },
          { label: <Term id="mtt">평균 응답 시간 (MTT)</Term>, value: t ? fmtMs(t.mean_ms) : '-' },
          { label: <Term id="mttfb">MTTFB</Term>, value: t ? fmtMs(t.mttfb_ms) : '-' },
          { label: <>성공한 <Term id="request">요청</Term></>, value: `${fmtCompact(tt.requests - tt.errors)} / ${fmtCompact(tt.requests)}` },
          { label: '에러', value: `${fmtCompact(tt.errors)}건 · 지금 ${fmtPct(t ? ratio(t.errors, t.requests) : 0)}` },
          { label: '에이전트', value: c ? `${c.agents}대 × ${c.vusers_per_agent}명` : '-' },
        ]}
      />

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
