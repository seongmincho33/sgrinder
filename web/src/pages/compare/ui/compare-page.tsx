import { Link, useSearchParams } from 'react-router'
import { useQueries } from '@tanstack/react-query'
import { api, type TestConfig, type TestRun } from '@/shared/api'
import {
  alignTimelines,
  compareHeadline,
  compareKpis,
  KPI_DEFS,
  kpisFromReport,
  testKeys,
  type KpiDelta,
  type RunKpis,
} from '@/entities/test-run'
import { tr, tx } from '@/shared/i18n'
import { Alert, Card, Empty, Term, TimeSeriesChart, type ChartSeries } from '@/shared/ui'
import { fmtClock, fmtCompact, fmtDateTime, fmtMs } from '@/shared/lib'
import './compare-page.css'

const COLORS = ['--series-1', '--series-2', '--series-3', '--series-4']

/**
 * Two to four finished runs side by side. The first column (the baseline run if there is one, otherwise the oldest run)
 * is the reference for changes and better or worse, and TPS and p95 are drawn over each other by elapsed time.
 */
export function ComparePage() {
  const [params] = useSearchParams()
  const ids = (params.get('ids') ?? '').split(',').filter(Boolean).slice(0, 4)
  const qs = useQueries({
    queries: ids.map((id) => ({ queryKey: testKeys.detail(id), queryFn: () => api.getTest(id) })),
  })
  const loading = qs.some((q) => q.isPending)
  const failed = qs.find((q) => q.error)?.error
  const tests = qs.map((q) => q.data).filter((t): t is TestRun => !!t && !!t.report)
  const runs = tests
    .map((t) => ({ t, k: kpisFromReport(t, t.report!) }))
    .sort((a, b) => (a.k.baseline === b.k.baseline ? a.k.at - b.k.at : a.k.baseline ? -1 : 1))

  if (ids.length < 2) {
    return (
      <main className="page">
        <div className="page__head">
          <h1>{tx('compare.compareRuns')}</h1>
        </div>
        <Empty>{tr('compare.choose2To4Finished', { link: <Link to="/tests">{tx('compare.testList')}</Link> })}</Empty>
      </main>
    )
  }

  const ref = runs[0]
  const deltas = runs.slice(1).map((r) => compareKpis(ref.k, r.k))
  const series: ChartSeries[] = runs.map((r, i) => ({ label: label(r.k, i), color: COLORS[i] }))
  const tps = alignTimelines(runs.map((r) => r.t.report!.timeline), (t) => t.rps)
  const p95 = alignTimelines(runs.map((r) => r.t.report!.timeline), (t) => t.p95_ms)

  return (
    <main className="page">
      <div className="page__head">
        <h1>{tx('compare.compareRuns')}</h1>
      </div>
      {failed && <Alert tone="critical">{tx('compare.someTestsCouldntBeLoaded', { message: failed.message })}</Alert>}
      {loading ? (
        <Empty>{tx('common.loading')}</Empty>
      ) : runs.length < 2 ? (
        <Empty>{tx('compare.youNeedAtLeast2')}</Empty>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          <ol className="compare-runs">
            {runs.map((r, i) => (
              <li key={r.t.id}>
                <span className="compare-runs__dot" style={{ background: `var(${COLORS[i]})` }} aria-hidden />
                <span>
                  <Link to={`/tests/${r.t.id}`}>{r.t.name}</Link>
                  {i === 0 && <span className="chip chip--tag">{r.k.baseline ? tx('compare.baselineRun') : tx('compare.comparedAgainst')}</span>}
                  <span className="card__sub"> · {fmtDateTime(r.k.at)} · {r.t.config.script_path}</span>
                </span>
                {i > 0 && (r.k.shape === ref.k.shape ? <Headline d={deltas[i - 1]} /> : <span className="compare-runs__head">{tx('compare.differentLoadSettingsNumbersFor')}</span>)}
              </li>
            ))}
          </ol>

          {new Set(runs.map((r) => r.k.shape)).size > 1 && (
            <Alert tone="warning">{tr('compare.theseRunsHaveDifferentLoad', { list: runs.map((r) => r.k.shape).join(' / ') })}</Alert>
          )}
          <Card data-ui="compare-metrics" title={tx('compare.keyMetrics')} sub={tx('compare.comparedWithTheFirstRun')}>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{tx('common.metric')}</th>
                    {runs.map((r, i) => (
                      <th key={r.t.id} className="num">
                        {label(r.k, i)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {KPI_DEFS.map((d) => (
                    <tr key={d.key}>
                      <td>{d.label}</td>
                      {runs.map((r, i) => {
                        const delta = i > 0 ? deltas[i - 1].find((x) => x.key === d.key)! : null
                        return (
                          <td key={r.t.id} className="num">
                            {fmtKpi(d.unit, r.k[d.key])}
                            {delta && <DeltaTag d={delta} />}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title={<>{tr('compare.overlaidByElapsedTime', { term: <Term id="tps">TPS</Term> })}</>}>
            <TimeSeriesChart data-ui="chart-compare-tps" data={tps as number[][]} version={runs.length} series={series} formatX={fmtClock} formatY={fmtCompact} syncKey="compare" />
          </Card>
          <Card title={<>{tr('common.responseTime', { term: <Term id="p95">p95</Term> })}</>}>
            <TimeSeriesChart data-ui="chart-compare-p95" data={p95 as number[][]} version={runs.length} series={series} formatX={fmtClock} formatY={fmtMs} syncKey="compare" />
          </Card>

          <ConfigDiff runs={runs.map((r) => r.t)} />
        </div>
      )}
    </main>
  )
}

const label = (k: RunKpis, i: number) => `${i + 1}. ${k.name.length > 18 ? `${k.name.slice(0, 17)}…` : k.name}`

const fmtKpi = (unit: string, v: number) => (unit === 'ms' ? fmtMs(v) : unit === 'pct' ? `${v.toFixed(2)}%` : fmtCompact(v))

function DeltaTag({ d }: { d: KpiDelta }) {
  const text =
    d.key === 'error_pct'
      ? `${d.cur - d.base >= 0 ? '+' : ''}${(d.cur - d.base).toFixed(2)}%p`
      : d.pct === null
        ? ''
        : `${d.pct >= 0 ? '+' : ''}${d.pct.toFixed(0)}%`
  const word = d.verdict === 'better' ? tx('compare.better') : d.verdict === 'worse' ? tx('compare.worse') : tx('compare.same')
  return (
    <span className={`delta is-${d.verdict}`}>
      {text} {word}
    </span>
  )
}

function Headline({ d }: { d: KpiDelta[] }) {
  const h = compareHeadline(d)
  return <span className={`compare-runs__head${h.tone ? ` is-${h.tone}` : ''}`}>{h.text}</span>
}

/** Only the settings that differ, to see at once whether they explain a difference in the figures */
function ConfigDiff({ runs }: { runs: TestRun[] }) {
  const rows: [string, (c: TestConfig, t: TestRun) => string][] = [
    [tx('common.script'), (_c, t) => `${t.config.script_path} r${t.script_revision}`],
    [tx('compare.loadModel'), (c) => (c.load_model === 'rate' ? tx('common.iterationsS', { rate: c.rate ?? 0 }) : tx('compare.concurrentUsers'))],
    [tx('compare.agentsVusers'), (c) => `${c.agents} × ${c.vusers_per_agent}`],
    [tx('common.stopCondition'), (c) => (c.threshold === 'duration' ? c.duration : tx('common.nIterations', { n: c.iterations ?? 0 }))],
    [tx('common.rampUp'), (c) => (c.ramp_up.enabled ? `${c.ramp_up.initial}→+${c.ramp_up.step}/${c.ramp_up.interval}` : tx('common.none'))],
    [tx('common.targetHosts'), (c) => c.target_hosts.map((h) => h.ip ? `${h.domain}=${h.ip}` : h.domain).join(', ') || '-'],
    [tx('common.requestTimeout'), (c) => c.timeout],
    [tx('common.scriptVariables'), (c) => (c.env ?? []).map((e) => `${e.name}=${e.value}`).join(', ') || '-'],
  ]
  const diff = rows.filter(([, f]) => new Set(runs.map((t) => f(t.config, t))).size > 1)
  return (
    <Card data-ui="compare-settings" title={tx('compare.settingDifferences')} sub={diff.length ? tx('compare.showsOnlyTheSettingsThat') : undefined}>
      {!diff.length ? (
        <p className="card__sub">{tx('compare.allSettingsAreTheSame')}</p>
      ) : (
        <table className="table">
          <tbody>
            {diff.map(([name, f]) => (
              <tr key={name}>
                <td>{name}</td>
                {runs.map((t) => (
                  <td key={t.id} className="mono">
                    {f(t.config, t)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  )
}
