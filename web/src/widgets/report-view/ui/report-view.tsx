import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import {
  agentSaturation,
  compareHeadline,
  compareKpis,
  CompareTable,
  ErrorSampleList,
  findInsights,
  kpisFromReport,
  kpisFromSummary,
  TrendCharts,
  slowedRequest,
  suggestNext,
  useScriptRuns,
  useTest,
  type RunKpis,
  reportVerdict,
  RequestCharts,
  requestSeriesFromTimeline,
  seriesFromTimeline,
  TimelineCharts,
  VerdictBanner,
} from '@/entities/test-run'
import { MonitorCharts } from '@/entities/monitor'
import { CommentEditor } from '@/features/test-comment'
import { askAssistant } from '@/features/assistant-chat'
import { askText, FindingList, NextTestCard } from '@/features/run-insights'
import { BaselineToggle } from '@/features/set-baseline'
import type { LatencySummary, Report, TestRun } from '@/shared/api'
import { serverText, tr, tx } from '@/shared/i18n'
import { Alert, Card, KpiStrip, Term } from '@/shared/ui'
import { fmtBytes, fmtClock, fmtCompact, fmtDateTime, fmtInt, fmtMs, fmtTtfb, fmtPct, ratio } from '@/shared/lib'
import { LatencySection } from './latency-section'
import './report-view.css'

type Section = 'summary' | 'latency' | 'history' | 'requests' | 'responses' | 'servers'

const END_REASON: Record<string, string> = {
  duration: tx('reportView.endedWhenTheSetTime'),
  iterations: tx('reportView.endedAfterAllIterationsFinished'),
  interrupted: tx('reportView.stoppedByTheUser'),
  too_many_errors: tx('reportView.stoppedAutomaticallyTooManyErrors'),
  init_failed: tx('reportView.stoppedAutomaticallyVusersFailedTo'),
  slo_breach: tx('reportView.stoppedAutomaticallyGoalMissed'),
  overran: tx('reportView.stoppedAutomaticallyOverran'),
  agent_lost: tx('reportView.anAgentWasLost'),
}

/**
 * Report of a finished test. Items of nGrinder's summary and detailed reports (vusers, TPS, Peak TPS, MTT, MTTFB,
 * runs/successes/errors, per-test charts, agent and target server monitors, log, comment) on one screen.
 */
export function ReportView({ test, report: r }: { test: TestRun; report: Report }) {
  const series = useMemo(() => seriesFromTimeline(r.timeline), [r])
  const perRequest = useMemo(() => requestSeriesFromTimeline(r.timeline), [r])
  const monitors = r.monitors ?? []
  const [mon, setMon] = useState(0)
  const t = r.total
  const c = test.config
  const errRate = ratio(t.errors, t.count)
  const checks = Object.entries(r.checks)
  const scriptErrors = Object.entries(r.script_errors).sort((a, b) => b[1] - a[1])
  const requests = Object.entries(r.requests).sort((a, b) => b[1].count - a[1].count)
  const counted = r.counted_secs ?? Math.max(1, r.duration_secs - c.ignore_samples * c.sampling_interval)
  const syncKey = `report-${test.id}`
  const picked = monitors[mon] ?? monitors[0]
  const [section, setSection] = useState<Section>('summary')
  const verdict = reportVerdict(r, c)
  const errBad = verdict.items.some((i) => i.key === 'error-rate' && !i.ok)
  const samples = r.error_samples ?? []
  const saturated = agentSaturation(monitors)
  const runs = useScriptRuns(c.script_path, 30)
  const current = useMemo(() => kpisFromReport(test, r), [test, r])
  const others = useMemo(
    () => (runs.data?.items ?? []).filter((x) => x.id !== test.id).map(kpisFromSummary).filter((x): x is RunKpis => !!x),
    [runs.data, test.id],
  )
  // What to compare with by default: the baseline run → the run right before this one
  const before = others.filter((o) => o.at < current.at)
  const defaultRef =
    others.find((o) => o.baseline) ?? before.find((o) => o.shape === current.shape) ?? before[0] ?? null
  const [refId, setRefId] = useState<string | null>(null)
  const ref = others.find((o) => o.id === refId) ?? defaultRef
  const deltas = ref ? compareKpis(ref, current) : null
  const sameShape = !ref || ref.shape === current.shape
  const headline = deltas
    ? sameShape
      ? compareHeadline(deltas)
      : { tone: undefined, text: tx('reportView.hardToCompareDirectlyThe', { from: ref!.shape, to: current.shape }) }
    : null
  const trendRuns = [...others.filter((o) => o.shape === current.shape), current]
  const trendHidden = others.length + 1 - trendRuns.length
  const findings = useMemo(
    () =>
      findInsights({
        ticks: r.timeline,
        config: test.config,
        monitors: r.monitors,
        errorSamples: r.error_samples,
        startedAt: r.started_at_unix_ms,
        interrupted: r.end_reason !== 'duration' && r.end_reason !== 'iterations',
      }),
    [r, test.config],
  )
  // Only when it got worse than a run with the same load, find in the earlier report which request caused it
  const worse = !!ref && sameShape && headline?.tone === 'critical'
  const refRun = useTest(worse ? ref.id : null)
  const slowed = worse && refRun.data?.report ? slowedRequest(refRun.data.report, r) : null
  const next = runs.isPending ? null : suggestNext({ config: c, report: r, findings, goalsMet: verdict.level !== 'fail', worse })
  const sections: [Section, string, number?][] = [
    ['summary', tx('common.summary')],
    ['latency', tx('latency.tab')],
    ['history', tx('reportView.comparisonAndTrend'), others.length],
    ['requests', tx('reportView.byRequest'), requests.length],
    ['responses', tx('reportView.statusCodesAndErrors'), samples.length + checks.length + scriptErrors.length + Object.keys(t.error_kinds).length],
    ['servers', tx('reportView.serverMonitoring'), monitors.length],
  ]
  const noResponse = t.error_kinds['no response'] ?? 0
  const sec = (k: Section) => `report__section${section === k ? ' is-active' : ''}`

  return (
    <div className="report">
      <p className="report__meta">{tr('reportView.startedEndedRan', { start: fmtDateTime(r.started_at_unix_ms), end: fmtDateTime(r.started_at_unix_ms + r.duration_secs * 1000), duration: fmtClock(r.duration_secs), reason: END_REASON[r.end_reason] ?? r.end_reason, ignored: c.ignore_samples > 0 && (
          <>{tr('reportView.firstNTerm', { n: c.ignore_samples, term: <Term id="ignore-samples">{tx('reportView.samplesLeftOutOfThe')}</Term> })}</>
        ) })}</p>
      {!!r.lost_agents?.length && <Alert tone="critical">{tx('reportView.agentsDidNotFinish', { list: r.lost_agents.join(', ') })}</Alert>}
      {noResponse > 0 ? (
        <Alert tone="critical">{tx('reportView.requestsGotNoResponse', { n: noResponse })}</Alert>
      ) : r.hard_stopped && (
        <Alert>{tx('reportView.someIterationsWereCutOff', { time: r.options.graceful_stop })}</Alert>
      )}
      {(r.unfinished_requests ?? 0) > 0 && (
        <Alert>{tx('reportView.requestsWereStillInProgress', { n: r.unfinished_requests! })}</Alert>
      )}

      {r.end_reason === 'slo_breach' && (
        <Alert tone="critical">{tr('reportView.theNumbersBelowAreThe', { strong: <strong>{tx('reportView.stoppedAutomaticallyBecauseAGoal')}</strong>, reason: serverText(r.abort_reason ?? '') })}</Alert>
      )}
      {(r.dropped_iterations ?? 0) > 0 && (
        <Alert tone="warning">{tr('reportView.thereWerentEnoughVusersSo', { term: <Term id="dropped-iterations">{tx('common.droppedIterations')}</Term>, n: fmtInt(r.dropped_iterations!) })}</Alert>
      )}
      {saturated.length > 0 && (
        <Alert tone="warning">{tr('reportView.theLoadGeneratingSideHit', { term: <Term id="agent-saturation">{tx('common.agentSaturation')}</Term>, list: saturated.map((a) => tx('reportView.cpuPeak', { name: a.name, pct: a.peakCpu.toFixed(0) })).join(', ') })}</Alert>
      )}

      <VerdictBanner verdict={verdict} cloneHref={`/tests/new?from=${test.id}`} />

      {headline && ref && (
        <div className={`report__compare-line${headline.tone ? ` is-${headline.tone}` : ''}`}>
          <span>{tr('reportView.comparedWithThe', { baseline: ref.baseline ? tx('reportView.baselineRun') : tx('reportView.previousRun'), name: ref.name, strong: <strong>{headline.text}</strong> })}</span>
          {slowed && <span>{tx('insight.slowedRequest', { name: slowed.name, base: fmtMs(slowed.base), cur: fmtMs(slowed.cur) })}</span>}
          <button type="button" className="link-btn" onClick={() => setSection('history')}>{tx('common.details')}</button>
        </div>
      )}

      <Card data-ui="findings" title={tx('insight.reportTitle')}>
        <div style={{ display: 'grid', gap: 14 }}>
          {findings.length ? (
            <FindingList testId={test.id} findings={findings} onAsk={(f) => askAssistant({ testId: test.id, text: askText(f) })} />
          ) : (
            <p className="card__sub" style={{ margin: 0 }}>{tx('insight.none')}</p>
          )}
          {next && <NextTestCard testId={test.id} config={c} next={next} />}
        </div>
      </Card>

      <div data-ui="report-kpis">
      <KpiStrip
        main={[
          { label: <>{tr('reportView.averageTerm', { term: <Term id="tps">TPS</Term> })}</>, value: fmtCompact(r.rps), hint: tx('common.peakValue', { tps: fmtCompact(t.peak_rps) }) },
          { label: <>{tr('common.responseTime', { term: <Term id="p95">p95</Term> })}</>, value: fmtMs(t.p95_ms), hint: `p50 ${fmtMs(t.p50_ms)} · p99 ${fmtMs(t.p99_ms)}` },
          { label: <Term id="error-rate">{tx('common.errorRate')}</Term>, value: fmtPct(errRate), hint: tx('reportView.nErrors', { n: fmtCompact(t.errors) }), tone: errBad ? 'critical' : undefined },
          { label: <Term id="vuser">{tx('common.vusers')}</Term>, value: fmtInt(c.agents * c.vusers_per_agent), hint: tx('common.nAgentsVusers', { n: c.agents, vusers: c.vusers_per_agent }) },
        ]}
        more={[
          { label: <Term id="mtt">{tx('common.averageResponseTimeMtt')}</Term>, value: <>{fmtMs(t.mean_ms)} <span className="card__sub">± {fmtMs(t.stddev_ms)}</span></> },
          { label: <Term id="mttfb">MTTFB</Term>, value: fmtTtfb(t.mttfb_ms) },
          { label: <>{tr('reportView.termSent', { term: <Term id="request">{tx('reportView.requests')}</Term> })}</>, value: <>{fmtCompact(t.count)} <span className="card__sub">{tx('reportView.nIterations', { n: fmtCompact(r.iterations) })}</span></> },
          { label: <Term id="threshold">{tx('common.duration')}</Term>, value: fmtClock(r.duration_secs) },
          { label: <Term id="bandwidth">{tx('reportView.dataReceived')}</Term>, value: fmtBytes(t.bytes) },
        ]}
      />
      </div>

      <div className="report__sections" role="tablist" aria-label={tx('reportView.viewReport')}>
        {sections.map(([k, label, n]) => (
          <button key={k} type="button" role="tab" className="chip" data-ui={`report-tab-${k}`} data-ui-press aria-selected={section === k} aria-pressed={section === k} onClick={() => setSection(k)}>
            {label}
            {n ? <span className="report__count">{n}</span> : null}
          </button>
        ))}
      </div>

      <div className={sec('summary')}>
      <TimelineCharts series={series} version={series.version} syncKey={syncKey} />
      <Card title={tx('reportView.comment')}>
        <CommentEditor id={test.id} initial={test.comment} />
      </Card>
      </div>

      <div className={sec('latency')}>
        <LatencySection report={r} />
      </div>

      <div className={sec('history')}>
        <Card
          data-ui="report-compare"
          title={<>{tx('reportView.compareWithOtherRuns')}</>}
          sub={<>{tx('reportView.finishedRunsOfTheSame', { script: c.script_path })}</>}
          actions={<BaselineToggle id={test.id} baseline={!!test.baseline} />}
        >
          {!others.length ? (
            <p className="card__sub">{tx('reportView.noOtherFinishedRunsOf')}</p>
          ) : (
            <div style={{ display: 'grid', gap: 10 }}>
              <label className="toolbar" style={{ fontSize: 13 }}>{tr('reportView.compareWith', { select: <select className="input" data-ui="report-compare-with" value={ref?.id ?? ''} onChange={(e) => setRefId(e.target.value)}>
                  {others.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.baseline ? '★ ' : ''}
                      {o.name} · {fmtDateTime(o.at)}
                    </option>
                  ))}
                </select>, link: ref && <Link data-ui="report-overlay" to={`/compare?ids=${ref.id},${test.id}`}>{tx('reportView.overlayCharts')}</Link> })}</label>
              {!sameShape && ref && (
                <Alert tone="warning">{tx('reportView.theLoadSettingsDifferThe', { other: ref.shape, current: current.shape })}</Alert>
              )}
              {deltas && ref && <CompareTable deltas={deltas} baseLabel={ref.baseline ? tx('common.baseline') : tx('reportView.otherRun')} curLabel={tx('reportView.thisRun')} />}
            </div>
          )}
        </Card>
        {trendRuns.length > 1 && (
          <Card
            title={tx('reportView.trend')}
            sub={tx('reportView.lastRunsWithTheSame', { shape: current.shape, n: trendRuns.length, hidden: trendHidden ? tx('reportView.withOtherSettingsLeftOut', { n: trendHidden }) : '' })}
          >
            <TrendCharts runs={trendRuns} />
          </Card>
        )}
      </div>

      <div className={sec('requests')}>
      <Card data-ui="stats-by-request" title={<>{tr('common.statsBy', { term: <Term id="request">{tx('common.request')}</Term> })}</>} sub={<>{tr('reportView.areComputedByMergingEach', { term: <Term id="percentile">{tx('reportView.percentiles')}</Term>, histogram: <Term id="hdr-histogram">{tx('reportView.hdrHistogram')}</Term> })}</>}>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{tx('common.request2')}</th>
                <th className="num">{tx('common.successful')}</th>
                <th className="num">{tx('common.errors')}</th>
                <th className="num"><Term id="error-rate">{tx('common.errorRate')}</Term></th>
                <th className="num"><Term id="tps">TPS</Term></th>
                <th className="num"><Term id="peak-tps">{tx('common.peakTps')}</Term></th>
                <th className="num"><Term id="mtt">MTT</Term></th>
                <th className="num"><Term id="stddev">{tx('reportView.stdDev')}</Term></th>
                <th className="num"><Term id="mttfb">MTTFB</Term></th>
                <th className="num">{tx('reportView.min')}</th>
                <th className="num"><Term id="p50">p50</Term></th>
                <th className="num">p90</th>
                <th className="num"><Term id="p95">p95</Term></th>
                <th className="num"><Term id="p99">p99</Term></th>
                <th className="num">{tx('reportView.max')}</th>
                <th className="num"><Term id="bandwidth">{tx('reportView.dataReceived')}</Term></th>
              </tr>
            </thead>
            <tbody>
              {requests.map(([name, m]) => (
                <Row key={name} ui={`request:${name}`} name={name} m={m} secs={counted} />
              ))}
              <Row name={tx('reportView.total')} m={t} secs={counted} strong />
            </tbody>
          </table>
        </div>
      </Card>

      <RequestCharts perRequest={perRequest} version={series.version} syncKey={syncKey} />
      </div>

      <div className={sec('responses')}>
      <Card data-ui="failed-requests" title={<Term id="error-sample">{tx('common.failedRequests')}</Term>} sub={tx('reportView.theLastFewRealRequests')}>
        <ErrorSampleList samples={samples} empty={t.errors ? tx('reportView.noSamplesWereKeptThe') : tx('common.noFailedRequests')} />
      </Card>
      <div className="report__grid">
        <Card data-ui="status-codes" title={tx('reportView.httpStatusCodes')}>
          <CountTable rows={Object.entries(t.statuses)} total={t.count} empty={tx('reportView.noResponse')} />
        </Card>
        <Card data-ui="error-types" title={<Term id="error-kinds">{tx('reportView.errorTypes')}</Term>}>
          <CountTable rows={Object.entries(t.error_kinds)} total={t.count} empty={tx('reportView.noErrors')} critical />
        </Card>
      </div>

      {checks.length > 0 && (
        <Card data-ui="checks" title={<Term id="check">Check</Term>}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{tx('common.name')}</th>
                  <th className="num">{tx('common.passed')}</th>
                  <th className="num">{tx('common.failed')}</th>
                  <th className="num">{tx('reportView.passRate')}</th>
                </tr>
              </thead>
              <tbody>
                {checks.map(([name, ck]) => {
                  const rate = ratio(ck.passes, ck.passes + ck.fails)
                  return (
                    <tr key={name}>
                      <td>{name}</td>
                      <td className="num">{fmtInt(ck.passes)}</td>
                      <td className="num">{fmtInt(ck.fails)}</td>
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
        <Card data-ui="script-errors" title={<Term id="script-error">{tx('common.scriptErrors')}</Term>}>
          <table className="table">
            <tbody>
              {scriptErrors.map(([msg, n]) => (
                <tr key={msg}>
                  <td className="mono" style={{ color: 'var(--critical-text)' }}>
                    {msg}
                  </td>
                  <td className="num">{tx('reportView.n', { n: fmtInt(n) })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      </div>

      <div className={sec('servers')}>
      {!picked && <p className="card__sub">{tx('reportView.noMonitoringData')}</p>}
      {picked && (
        <Card
          title={<Term id="monitoring">{tx('common.monitoring')}</Term>}
          sub={tx('reportView.cpuMemoryAndNetworkOf')}
          actions={
            <select className="input" data-ui="monitor-pick" aria-label={tx('reportView.monitoredMachine')} value={mon} onChange={(e) => setMon(Number(e.target.value))}>
              {monitors.map((m, i) => (
                <option key={m.kind + m.name} value={i}>
                  {m.kind === 'agent' ? tx('common.agent') : tx('common.targetServer')}: {m.name}
                </option>
              ))}
            </select>
          }
        >
          <MonitorCharts samples={picked.samples} syncKey={syncKey} />
        </Card>
      )}

      </div>
    </div>
  )
}

function Row({ name, m, secs, strong, ui }: { ui?: string; name: string; m: LatencySummary; secs: number; strong?: boolean }) {
  const e = ratio(m.errors, m.count)
  return (
    <tr data-ui={ui} style={strong ? { fontWeight: 600 } : undefined}>
      <td>{name}</td>
      <td className="num">{fmtInt(m.count - m.errors)}</td>
      <td className="num">{fmtInt(m.errors)}</td>
      <td className="num" style={e >= 0.01 ? { color: 'var(--critical-text)' } : undefined}>
        {fmtPct(e)}
      </td>
      <td className="num">{fmtCompact(m.count / secs)}</td>
      <td className="num">{fmtCompact(m.peak_rps)}</td>
      <td className="num">{fmtMs(m.mean_ms)}</td>
      <td className="num">{fmtMs(m.stddev_ms)}</td>
      <td className="num">{fmtTtfb(m.mttfb_ms)}</td>
      <td className="num">{fmtMs(m.min_ms)}</td>
      <td className="num">{fmtMs(m.p50_ms)}</td>
      <td className="num">{fmtMs(m.p90_ms)}</td>
      <td className="num">{fmtMs(m.p95_ms)}</td>
      <td className="num">{fmtMs(m.p99_ms)}</td>
      <td className="num">{fmtMs(m.max_ms)}</td>
      <td className="num">{fmtBytes(m.bytes)}</td>
    </tr>
  )
}

/** The bar only helps to see the proportion; the number and name are always there too. */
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
