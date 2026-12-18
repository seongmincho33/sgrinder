import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import {
  agentSaturation,
  compareHeadline,
  compareKpis,
  CompareTable,
  ErrorSampleList,
  kpisFromReport,
  kpisFromSummary,
  TrendCharts,
  useScriptRuns,
  type RunKpis,
  computeVerdict,
  RequestCharts,
  requestSeriesFromTimeline,
  seriesFromTimeline,
  TimelineCharts,
  VerdictBanner,
} from '@/entities/test-run'
import { MonitorCharts } from '@/entities/monitor'
import { CommentEditor } from '@/features/test-comment'
import { BaselineToggle } from '@/features/set-baseline'
import type { LatencySummary, Report, TestRun } from '@/shared/api'
import { Alert, Card, KpiStrip, Term } from '@/shared/ui'
import { fmtBytes, fmtClock, fmtCompact, fmtDateTime, fmtInt, fmtMs, fmtPct, ratio } from '@/shared/lib'
import './report-view.css'

type Section = 'summary' | 'history' | 'requests' | 'responses' | 'servers'

const END_REASON: Record<string, string> = {
  duration: '설정한 시간이 끝나서 종료',
  iterations: '반복 횟수를 모두 채워서 종료',
  interrupted: '사용자가 중지',
  too_many_errors: '에러가 너무 많아 자동 중지',
  init_failed: 'vuser 시작(init) 실패로 자동 중지',
  slo_breach: '목표를 넘어서 자동 중지',
}

/**
 * 끝난 테스트의 리포트. nGrinder 의 요약·상세 리포트 항목(vuser, TPS, Peak TPS, MTT, MTTFB,
 * 실행/성공/에러 수, 테스트별 차트, 에이전트·대상 서버 모니터, 로그, 코멘트)을 한 화면에.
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
  const counted = Math.max(1, r.duration_secs - c.ignore_samples * c.sampling_interval)
  const syncKey = `report-${test.id}`
  const picked = monitors[mon] ?? monitors[0]
  const [section, setSection] = useState<Section>('summary')
  const checkPasses = checks.reduce((a, [, ck]) => a + ck.passes, 0)
  const checkFails = checks.reduce((a, [, ck]) => a + ck.fails, 0)
  const verdict = computeVerdict({ requests: t.count, errors: t.errors, p95_ms: t.p95_ms, rps: r.rps, checkPasses, checkFails }, c.slo)
  const errBad = verdict.items.some((i) => i.key === 'error-rate' && !i.ok)
  const samples = r.error_samples ?? []
  const saturated = agentSaturation(monitors)
  const runs = useScriptRuns(c.script_path, 30)
  const current = useMemo(() => kpisFromReport(test, r), [test, r])
  const others = useMemo(
    () => (runs.data?.items ?? []).filter((x) => x.id !== test.id).map(kpisFromSummary).filter((x): x is RunKpis => !!x),
    [runs.data, test.id],
  )
  // 비교 대상 기본값: 기준 실행 → 이 실행 바로 전 실행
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
      : { tone: undefined, text: `부하 설정이 달라 직접 비교하기 어렵습니다 (${ref!.shape} → ${current.shape})` }
    : null
  const trendRuns = [...others.filter((o) => o.shape === current.shape), current]
  const trendHidden = others.length + 1 - trendRuns.length
  const sections: [Section, string, number?][] = [
    ['summary', '요약'],
    ['history', '비교·추이', others.length],
    ['requests', '요청별', requests.length],
    ['responses', '응답 코드·에러', samples.length + checks.length + scriptErrors.length + Object.keys(t.error_kinds).length],
    ['servers', '서버 모니터링', monitors.length],
  ]
  const sec = (k: Section) => `report__section${section === k ? ' is-active' : ''}`

  return (
    <div className="report">
      <p className="report__meta">
        {fmtDateTime(r.started_at_unix_ms)} 시작 · {fmtDateTime(r.started_at_unix_ms + r.duration_secs * 1000)} 종료 ·{' '}
        {fmtClock(r.duration_secs)} 동안 · {END_REASON[r.end_reason] ?? r.end_reason}
        {c.ignore_samples > 0 && (
          <>
            {' · '}처음 {c.ignore_samples}개 <Term id="ignore-samples">샘플은 통계에서 제외</Term>
          </>
        )}
      </p>
      {r.hard_stopped && (
        <Alert>일부 반복이 graceful_stop({r.options.graceful_stop}) 안에 끝나지 않아 강제로 끊겼습니다. 마지막 구간 수치는 조금 적게 잡혔을 수 있습니다.</Alert>
      )}

      {r.end_reason === 'slo_breach' && (
        <Alert tone="critical">
          <strong>목표를 넘어서 자동으로 멈췄습니다.</strong> {r.abort_reason ?? ''} 아래 수치는 멈추기 전까지의 값입니다.
        </Alert>
      )}
      {(r.dropped_iterations ?? 0) > 0 && (
        <Alert tone="warning">
          vuser 가 모자라 <Term id="dropped-iterations">시작하지 못한 반복</Term> {fmtInt(r.dropped_iterations!)}회가 있었습니다. 서버가 느려져
          목표 초당 반복 수를 채우지 못했다는 뜻입니다. 에이전트당 최대 vuser 를 늘리면 더 많이 시도합니다.
        </Alert>
      )}
      {saturated.length > 0 && (
        <Alert tone="warning">
          <Term id="agent-saturation">에이전트 포화</Term>: {saturated.map((a) => `${a.name} (CPU 최고 ${a.peakCpu.toFixed(0)}%)`).join(', ')}.
          부하를 만드는 쪽이 한계여서 응답 시간이 실제보다 길게 잡혔을 수 있습니다. 에이전트를 늘려 다시 재 보세요.
        </Alert>
      )}

      <VerdictBanner verdict={verdict} cloneHref={`/tests/new?from=${test.id}`} />

      {headline && ref && (
        <div className={`report__compare-line${headline.tone ? ` is-${headline.tone}` : ''}`}>
          <span>
            {ref.baseline ? '기준 실행' : '직전 실행'}({ref.name}) 대비: <strong>{headline.text}</strong>
          </span>
          <button type="button" className="link-btn" onClick={() => setSection('history')}>
            자세히
          </button>
        </div>
      )}

      <KpiStrip
        main={[
          { label: <>평균 <Term id="tps">TPS</Term></>, value: fmtCompact(r.rps), hint: `Peak ${fmtCompact(t.peak_rps)}` },
          { label: <>응답 시간 <Term id="p95">p95</Term></>, value: fmtMs(t.p95_ms), hint: `p50 ${fmtMs(t.p50_ms)} · p99 ${fmtMs(t.p99_ms)}` },
          { label: <Term id="error-rate">에러율</Term>, value: fmtPct(errRate), hint: `에러 ${fmtCompact(t.errors)}건`, tone: errBad ? 'critical' : undefined },
          { label: <Term id="vuser">vuser</Term>, value: fmtInt(c.agents * c.vusers_per_agent), hint: `에이전트 ${c.agents}대 × ${c.vusers_per_agent}명` },
        ]}
        more={[
          { label: <Term id="mtt">평균 응답 시간 (MTT)</Term>, value: <>{fmtMs(t.mean_ms)} <span className="card__sub">± {fmtMs(t.stddev_ms)}</span></> },
          { label: <Term id="mttfb">MTTFB</Term>, value: fmtMs(t.mttfb_ms) },
          { label: <>실행한 <Term id="request">요청</Term></>, value: <>{fmtCompact(t.count)} <span className="card__sub">반복 {fmtCompact(r.iterations)}</span></> },
          { label: <Term id="threshold">실행 시간</Term>, value: fmtClock(r.duration_secs) },
          { label: <Term id="bandwidth">받은 데이터</Term>, value: fmtBytes(t.bytes) },
        ]}
      />

      <div className="report__sections" role="tablist" aria-label="리포트 보기">
        {sections.map(([k, label, n]) => (
          <button key={k} type="button" role="tab" className="chip" aria-selected={section === k} aria-pressed={section === k} onClick={() => setSection(k)}>
            {label}
            {n ? <span className="report__count">{n}</span> : null}
          </button>
        ))}
      </div>

      <div className={sec('summary')}>
      <TimelineCharts series={series} version={series.version} syncKey={syncKey} />
      <Card title="코멘트">
        <CommentEditor id={test.id} initial={test.comment} />
      </Card>
      </div>

      <div className={sec('history')}>
        <Card
          title={<>다른 실행과 비교</>}
          sub={<>같은 스크립트({c.script_path})로 끝난 실행. ±5% 안쪽 변화는 측정 오차로 보고 "비슷"으로 표시</>}
          actions={<BaselineToggle id={test.id} baseline={!!test.baseline} />}
        >
          {!others.length ? (
            <p className="card__sub">
              이 스크립트로 끝난 다른 실행이 아직 없습니다. 한 번 더 돌리면 여기서 자동으로 비교합니다. 비교 기준으로 쓰고 싶은 실행은 "기준
              실행으로 지정"을 눌러 두세요.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: 10 }}>
              <label className="toolbar" style={{ fontSize: 13 }}>
                비교 대상
                <select className="input" value={ref?.id ?? ''} onChange={(e) => setRefId(e.target.value)}>
                  {others.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.baseline ? '★ ' : ''}
                      {o.name} · {fmtDateTime(o.at)}
                    </option>
                  ))}
                </select>
                {ref && <Link to={`/compare?ids=${ref.id},${test.id}`}>차트 겹쳐 보기</Link>}
              </label>
              {!sameShape && ref && (
                <Alert tone="warning">
                  부하 설정이 다릅니다: 비교 대상은 {ref.shape}, 이 실행은 {current.shape}. 수치 차이에는 서버 변화와 부하 차이가 섞여 있습니다.
                </Alert>
              )}
              {deltas && ref && <CompareTable deltas={deltas} baseLabel={ref.baseline ? '기준' : '비교 대상'} curLabel="이 실행" />}
            </div>
          )}
        </Card>
        {trendRuns.length > 1 && (
          <Card
            title="추이"
            sub={`부하 설정이 같은(${current.shape}) 최근 ${trendRuns.length}번 실행. 점선은 기준 실행${trendHidden ? ` · 설정이 다른 ${trendHidden}번은 뺐습니다` : ''}`}
          >
            <TrendCharts runs={trendRuns} />
          </Card>
        )}
      </div>

      <div className={sec('requests')}>
      <Card title={<><Term id="request">요청</Term>별 통계</>} sub={<><Term id="percentile">백분위</Term>는 요청별 <Term id="hdr-histogram">HDR 히스토그램</Term>을 병합해서 계산</>}>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>요청</th>
                <th className="num">성공</th>
                <th className="num">에러</th>
                <th className="num"><Term id="error-rate">에러율</Term></th>
                <th className="num"><Term id="tps">TPS</Term></th>
                <th className="num"><Term id="peak-tps">Peak TPS</Term></th>
                <th className="num"><Term id="mtt">MTT</Term></th>
                <th className="num"><Term id="stddev">표준편차</Term></th>
                <th className="num"><Term id="mttfb">MTTFB</Term></th>
                <th className="num">최소</th>
                <th className="num"><Term id="p50">p50</Term></th>
                <th className="num">p90</th>
                <th className="num"><Term id="p95">p95</Term></th>
                <th className="num"><Term id="p99">p99</Term></th>
                <th className="num">최대</th>
                <th className="num"><Term id="bandwidth">받은 데이터</Term></th>
              </tr>
            </thead>
            <tbody>
              {requests.map(([name, m]) => (
                <Row key={name} name={name} m={m} secs={counted} />
              ))}
              <Row name="전체" m={t} secs={counted} strong />
            </tbody>
          </table>
        </div>
      </Card>

      <RequestCharts perRequest={perRequest} version={series.version} syncKey={syncKey} />
      </div>

      <div className={sec('responses')}>
      <Card title={<Term id="error-sample">실패한 요청</Term>} sub="에러 종류마다 최근 몇 건의 실제 요청과 응답 (본문 앞 4KB)">
        <ErrorSampleList samples={samples} empty={t.errors ? '보관된 샘플이 없습니다 (이전 버전에서 실행한 테스트).' : '실패한 요청이 없습니다.'} />
      </Card>
      <div className="report__grid">
        <Card title="HTTP 상태 코드">
          <CountTable rows={Object.entries(t.statuses)} total={t.count} empty="응답 없음" />
        </Card>
        <Card title={<Term id="error-kinds">에러 종류</Term>}>
          <CountTable rows={Object.entries(t.error_kinds)} total={t.count} empty="에러 없음" critical />
        </Card>
      </div>

      {checks.length > 0 && (
        <Card title={<Term id="check">Check</Term>}>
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
        <Card title={<Term id="script-error">스크립트 에러</Term>}>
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

      </div>

      <div className={sec('servers')}>
      {!picked && <p className="card__sub">모니터링 값이 없습니다. 새 테스트에서 대상 호스트를 넣으면 대상 서버의 CPU·메모리·네트워크도 기록합니다.</p>}
      {picked && (
        <Card
          title={<Term id="monitoring">모니터링</Term>}
          sub="에이전트와 대상 서버의 CPU, 메모리, 네트워크"
          actions={
            <select className="input" aria-label="모니터 대상" value={mon} onChange={(e) => setMon(Number(e.target.value))}>
              {monitors.map((m, i) => (
                <option key={m.kind + m.name} value={i}>
                  {m.kind === 'agent' ? '에이전트' : '대상 서버'}: {m.name}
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

function Row({ name, m, secs, strong }: { name: string; m: LatencySummary; secs: number; strong?: boolean }) {
  const e = ratio(m.errors, m.count)
  return (
    <tr style={strong ? { fontWeight: 600 } : undefined}>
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
      <td className="num">{fmtMs(m.mttfb_ms)}</td>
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
