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
import { Alert, Card, Empty, Term, TimeSeriesChart, type ChartSeries } from '@/shared/ui'
import { fmtClock, fmtCompact, fmtDateTime, fmtMs } from '@/shared/lib'
import './compare-page.css'

const COLORS = ['--series-1', '--series-2', '--series-3', '--series-4']

/**
 * 끝난 실행 2~4개를 나란히. 첫 열(기준 실행이 있으면 그것, 없으면 가장 오래된 실행)을
 * 기준으로 변화와 좋아짐/나빠짐을 보여주고, TPS·p95 를 경과 시간에 겹쳐 그립니다.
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
          <h1>실행 비교</h1>
        </div>
        <Empty>
          <Link to="/tests">테스트 목록</Link>에서 끝난 테스트를 2~4개 골라 "비교"를 누르세요.
        </Empty>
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
        <h1>실행 비교</h1>
      </div>
      {failed && <Alert tone="critical">불러오지 못한 테스트가 있습니다: {failed.message}</Alert>}
      {loading ? (
        <Empty>불러오는 중…</Empty>
      ) : runs.length < 2 ? (
        <Empty>비교하려면 리포트가 있는 테스트가 2개 이상 필요합니다.</Empty>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          <ol className="compare-runs">
            {runs.map((r, i) => (
              <li key={r.t.id}>
                <span className="compare-runs__dot" style={{ background: `var(${COLORS[i]})` }} aria-hidden />
                <span>
                  <Link to={`/tests/${r.t.id}`}>{r.t.name}</Link>
                  {i === 0 && <span className="chip chip--tag">{r.k.baseline ? '★ 기준 실행' : '비교 기준'}</span>}
                  <span className="card__sub"> · {fmtDateTime(r.k.at)} · {r.t.config.script_path}</span>
                </span>
                {i > 0 && (r.k.shape === ref.k.shape ? <Headline d={deltas[i - 1]} /> : <span className="compare-runs__head">부하 설정이 달라 수치만 참고</span>)}
              </li>
            ))}
          </ol>

          {new Set(runs.map((r) => r.k.shape)).size > 1 && (
            <Alert tone="warning">
              부하 설정이 서로 다릅니다 ({runs.map((r) => r.k.shape).join(' / ')}). 아래 차이에는 서버 변화와 부하 차이가 섞여 있으니, 같은 설정으로 다시 돌린
              실행끼리 비교하는 것이 정확합니다. 다른 설정은 맨 아래 "설정 차이"에 있습니다.
            </Alert>
          )}
          <Card title="핵심 수치" sub={`첫 번째 실행 대비. ±5% 안쪽 변화는 측정 오차로 보고 "비슷"으로 표시`}>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>지표</th>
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

          <Card title={<><Term id="tps">TPS</Term> (경과 시간 기준으로 겹침)</>}>
            <TimeSeriesChart data={tps as number[][]} version={runs.length} series={series} formatX={fmtClock} formatY={fmtCompact} syncKey="compare" />
          </Card>
          <Card title={<>응답 시간 <Term id="p95">p95</Term></>}>
            <TimeSeriesChart data={p95 as number[][]} version={runs.length} series={series} formatX={fmtClock} formatY={fmtMs} syncKey="compare" />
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
  const word = d.verdict === 'better' ? '좋아짐' : d.verdict === 'worse' ? '나빠짐' : '비슷'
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

/** 설정이 다른 항목만. 수치 차이가 설정 차이 때문인지 바로 보이게 */
function ConfigDiff({ runs }: { runs: TestRun[] }) {
  const rows: [string, (c: TestConfig, t: TestRun) => string][] = [
    ['스크립트', (_c, t) => `${t.config.script_path} r${t.script_revision}`],
    ['부하 모델', (c) => (c.load_model === 'rate' ? `초당 ${c.rate}회` : '동시 사용자')],
    ['에이전트 × vuser', (c) => `${c.agents} × ${c.vusers_per_agent}`],
    ['종료 조건', (c) => (c.threshold === 'duration' ? c.duration : `${c.iterations}회`)],
    ['램프업', (c) => (c.ramp_up.enabled ? `${c.ramp_up.initial}→+${c.ramp_up.step}/${c.ramp_up.interval}` : '없음')],
    ['대상 호스트', (c) => c.target_hosts.map((h) => h.ip ? `${h.domain}=${h.ip}` : h.domain).join(', ') || '-'],
    ['요청 타임아웃', (c) => c.timeout],
    ['스크립트 변수', (c) => (c.env ?? []).map((e) => `${e.name}=${e.value}`).join(', ') || '-'],
  ]
  const diff = rows.filter(([, f]) => new Set(runs.map((t) => f(t.config, t))).size > 1)
  return (
    <Card title="설정 차이" sub={diff.length ? '실행마다 다른 설정만 보여줍니다' : undefined}>
      {!diff.length ? (
        <p className="card__sub">설정이 모두 같습니다. 차이는 서버나 환경 쪽에서 생긴 것입니다.</p>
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
