import { useMemo, useState } from 'react'
import {
  agentSaturation,
  ErrorSampleList,
  findInsights,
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
import { askAssistant } from '@/features/assistant-chat'
import { askText, FindingList } from '@/features/run-insights'
import type { Tick } from '@/shared/api'
import type { ReactNode } from 'react'
import { tr, tx } from '@/shared/i18n'
import { Alert, Card, KpiStrip, Term } from '@/shared/ui'
import { fmtClock, fmtCompact, fmtInt, fmtMs, fmtTtfb, fmtPct, parseDurationSecs, ratio } from '@/shared/lib'
import './live-dashboard.css'

/**
 * A running test. Shows everything on nGrinder's running screen: summary (vusers, TPS, Peak TPS, MTT, successes/errors, progress),
 * sampling table (latest interval/accumulated), state of agents and target servers, and the progress log.
 */
export function LiveDashboard({
  live,
  series,
  perRequest,
  ticks,
  stopButton,
}: {
  live: LiveState
  series: TickSeries
  perRequest: Map<string, RequestSeries>
  ticks: Tick[]
  /** Stop button to pin to the run bar (features are passed in by the page) */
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
  const rateModel = c?.load_model === 'rate'
  const saturated = agentSaturation(live.monitors)
  const slo = c?.slo
  const { version, monitors, errorSamples } = live
  const findings = useMemo(
    () =>
      test && version > 0
        ? findInsights({ ticks, config: test.config, monitors, errorSamples, startedAt: test.started_at_unix_ms, interrupted: live.status === 'stopping' })
        : [],
    // ticks grows in place, so changes are detected through version
    [test, version, ticks, monitors, errorSamples, live.status],
  )
  const pct = total > 0 ? Math.min(100, (elapsed / total) * 100) : null

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {live.connection !== 'open' && (
        <Alert>{live.connection === 'connecting' ? tx('liveDashboard.connectingToTheLiveStream') : tx('liveDashboard.connectionLostReconnecting')}</Alert>
      )}
      {live.status === 'stopping' && (
        <Alert>{tr('liveDashboard.noNewIterationsAreStarting', { term: <Term id="graceful-stop">graceful stop</Term>, time: c?.graceful_stop })}</Alert>
      )}

      <div className="run-bar" data-ui="run-status" role="region" aria-label={tx('liveDashboard.runStatus')}>
        <div className="run-bar__progress">
          <div className="run-bar__clock">
            <strong>{fmtClock(elapsed)}</strong>
            <span>{total > 0 ? tx('liveDashboard.totalLeftLeft', { total: fmtClock(total), left: fmtClock(Math.max(0, total - elapsed)) }) : c?.iterations ? tx('common.iterationsPerVuser', { n: c.iterations }) : ''}</span>
          </div>
          {pct !== null && (
            <div className="live-progress" role="progressbar" aria-label={tx('liveDashboard.progress')} aria-valuemin={0} aria-valuemax={total} aria-valuenow={elapsed}>
              <div style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>
        <dl className="run-bar__nums">
          <div>
            <dt>{rateModel ? <>{tr('liveDashboard.workingTerm', { term: <Term id="vuser">{tx('common.vusers')}</Term> })}</> : <Term id="vuser">{tx('common.vusers')}</Term>}</dt>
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
            <dt><Term id="error-rate">{tx('common.errorRate')}</Term></dt>
            <dd>{fmtPct(errRate)}</dd>
          </div>
        </dl>
        {stopButton}
      </div>

      {saturated.length > 0 && (
        <Alert tone="warning">{tr('liveDashboard.responseTimesNowIncludeDelay', { term: <Term id="agent-saturation">{tx('common.agentSaturation')}</Term>, list: saturated.map((a) => `${a.name} CPU ${a.peakCpu.toFixed(0)}%`).join(', ') })}</Alert>
      )}
      {tt.dropped > 0 && (
        <Alert tone="warning">{tr('liveDashboard.notEnoughVusersTheServer', { term: <Term id="dropped-iterations">{tx('common.droppedIterations')}</Term>, dropped: fmtInt(tt.dropped), rate: fmtInt(c?.rate ?? 0) })}</Alert>
      )}

      <VerdictBanner verdict={verdict} live />
      {slo?.abort_on_breach && (
        <p className="card__sub" style={{ margin: '-8px 0 0' }}>{tr('liveDashboard.isOnTheTestStops', { term: <Term id="auto-stop">{tx('liveDashboard.autoStop')}</Term>, secs: slo.abort_window_secs ?? 10 })}</p>
      )}

      {test && findings.length > 0 && (
        <Card data-ui="findings" title={tx('insight.liveTitle')}>
          <FindingList testId={test.id} findings={findings} onAsk={(f) => askAssistant({ testId: test.id, text: askText(f) })} />
        </Card>
      )}

      <KpiStrip
        main={[]}
        more={[
          { label: <Term id="peak-tps">{tx('common.peakTps')}</Term>, value: fmtCompact(tt.peakRps) },
          { label: <Term id="mtt">{tx('common.averageResponseTimeMtt')}</Term>, value: t ? fmtMs(t.mean_ms) : '-' },
          { label: <Term id="mttfb">MTTFB</Term>, value: t ? fmtTtfb(t.mttfb_ms) : '-' },
          { label: <>{tr('liveDashboard.successfulTerm', { term: <Term id="request">{tx('liveDashboard.requests')}</Term> })}</>, value: `${fmtCompact(tt.requests - tt.errors)} / ${fmtCompact(tt.requests)}` },
          { label: tx('common.errors'), value: tx('liveDashboard.nRateNow', { n: fmtCompact(tt.errors), rate: fmtPct(t ? ratio(t.errors, t.requests) : 0) }) },
          { label: tx('common.agents'), value: c ? tx('liveDashboard.nAgentsVusers', { n: c.agents, vusers: c.vusers_per_agent }) : '-' },
          ...(rateModel ? [{ label: <Term id="arrival-rate">{tx('liveDashboard.targetIterationsS')}</Term>, value: fmtInt(c?.rate ?? 0) }] : []),
        ]}
      />

      <Card
        data-ui="stats-by-request"
        title={<>{tr('common.statsBy', { term: <Term id="request">{tx('common.request')}</Term> })}</>}
        sub={mode === 'latest' ? tx('liveDashboard.theMostRecentSamplingInterval') : tx('liveDashboard.fromTheStartUntilNow')}
        actions={
          <span className="toolbar">
            <button type="button" className="chip" data-ui="stats-latest" data-ui-press aria-pressed={mode === 'latest'} onClick={() => setMode('latest')}>{tx('liveDashboard.latestInterval')}</button>
            <button type="button" className="chip" data-ui="stats-cumulative" data-ui-press aria-pressed={mode === 'accum'} onClick={() => setMode('accum')}>{tx('liveDashboard.cumulative')}</button>
          </span>
        }
      >
        <SamplingTable rows={rows} />
      </Card>

      {live.scriptErrors.length > 0 && (
        <Card data-ui="script-errors" title={<Term id="script-error">{tx('common.scriptErrors')}</Term>} sub={tx('liveDashboard.errorsSeenForTheFirst')}>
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

      {(live.errorSamples.length > 0 || tt.errors > 0) && (
        <Card data-ui="failed-requests" title={<Term id="error-sample">{tx('common.failedRequests')}</Term>} sub={tx('liveDashboard.theLastFewRealRequests')}>
          <ErrorSampleList samples={live.errorSamples} empty={tx('liveDashboard.collectingSamples')} />
        </Card>
      )}

      <TimelineCharts series={series} version={live.version} syncKey={syncKey} />
      <RequestCharts perRequest={perRequest} version={live.version} syncKey={syncKey} />

      <div className="grid-2">
        <Card data-ui="agent-status" title={<>{tr('liveDashboard.termStatus', { term: <Term id="agent">{tx('common.agent')}</Term> })}</>}>
          <MonitorTable monitors={agents} empty={tx('liveDashboard.waitingForAgentData')} />
        </Card>
        <Card data-ui="target-status" title={<>{tr('liveDashboard.termStatus', { term: <Term id="target-host">{tx('common.targetServer')}</Term> })}</>}>
          <MonitorTable monitors={targets} empty={tx('liveDashboard.noTargetHostsAreSet')} />
        </Card>
      </div>
      {targets.map((m) => (
        <Card key={m.name} title={tx('liveDashboard.targetServer', { name: m.name })}>
          <MonitorCharts samples={m.samples} syncKey={syncKey} />
        </Card>
      ))}

      <Card data-ui="test-log" title={tx('common.progressLog')}>
        <LogList logs={live.logs} follow />
      </Card>
    </div>
  )
}
