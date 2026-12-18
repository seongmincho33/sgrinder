import { Link } from 'react-router'
import type { Agent, AgentState, TestRunSummary } from '@/shared/api'
import { StatusBadge, summaryVerdict, useTestList, VerdictBadge } from '@/entities/test-run'
import { AgentStateBadge, useAgents } from '@/entities/agent'
import { RunTestButton } from '@/features/start-test'
import { StopTestButton } from '@/features/stop-test'
import { Alert, Card, Empty, Stat, Term } from '@/shared/ui'
import { fmtCompact, fmtDateTime, fmtInt, fmtMs, fmtPct, ratio } from '@/shared/lib'
import './home-page.css'

const DONE = new Set(['finished', 'stopped', 'failed'])
const RECENT = 6

/** 몇 분 전 같은 상대 시간 (홈은 "지금"에 대한 화면이라 절대 시각보다 읽기 쉬움) */
function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (s < 60) return '방금'
  if (s < 3600) return `${Math.floor(s / 60)}분 전`
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}일 전`
  return fmtDateTime(ms)
}

function until(ms: number): string {
  const s = Math.round((ms - Date.now()) / 1000)
  if (s <= 60) return '곧'
  if (s < 3600) return `${Math.ceil(s / 60)}분 뒤`
  if (s < 86400) return `${Math.round(s / 3600)}시간 뒤`
  return fmtDateTime(ms)
}

const vusers = (t: TestRunSummary) => t.config.agents * t.config.vusers_per_agent

/**
 * 홈: "지금 무엇이 돌고 있고, 최근 결과는 괜찮았고, 다음에 무엇이 실행되는가"를 한 화면에.
 * 각 목록은 자기 장소(테스트·에이전트)로 이어집니다.
 */
export function HomePage() {
  const running = useTestList({ filter: 'running', page: 0, size: 5 })
  const recent = useTestList({ filter: 'all', page: 0, size: 40 })
  const scheduled = useTestList({ filter: 'scheduled', page: 0, size: 5 })
  const ready = useTestList({ filter: 'ready', page: 0, size: 5 })
  const agents = useAgents(5000)

  const done = (recent.data?.items ?? []).filter((t) => DONE.has(t.status))
  const judged = done.map((t) => ({ t, v: summaryVerdict(t) })).filter((x) => x.v && x.v.level !== 'none')
  const passed = judged.filter((x) => x.v!.level === 'pass').length
  const lastRuns = done.slice(0, RECENT)

  const agentList = agents.data ?? []
  const online = agentList.filter((a) => a.state !== 'offline' && a.approved).length

  const upcoming = [...(scheduled.data?.items ?? [])].sort((a, b) => (a.scheduled_at_unix_ms ?? 0) - (b.scheduled_at_unix_ms ?? 0))
  const readyItems = ready.data?.items ?? []
  const empty = recent.data && recent.data.total === 0

  const err = running.error ?? recent.error
  return (
    <main className="page home">
      <div className="page__head">
        <div>
          <h1>홈</h1>
          <p className="home__lede">지금 실행 중인 테스트, 최근 결과, 다음에 실행될 테스트를 한눈에 봅니다.</p>
        </div>
      </div>

      {err && <Alert tone="critical">현황을 불러오지 못했습니다: {err.message}</Alert>}

      {empty && <GettingStarted />}

      <div className="home__kpis">
        <Card>
          <Stat
            label="실행 중"
            value={running.data ? fmtInt(running.data.total) : '–'}
            hint={running.data?.total ? `vuser ${fmtInt((running.data.items ?? []).reduce((n, t) => n + vusers(t), 0))}명` : '쉬는 중'}
          />
        </Card>
        <Card>
          <Stat
            label={
              <>
                최근 <Term id="slo">목표</Term> 통과
              </>
            }
            value={judged.length ? `${passed}/${judged.length}` : '–'}
            hint={judged.length ? `통과율 ${fmtPct(ratio(passed, judged.length))}` : '끝난 테스트 없음'}
            tone={judged.length && passed < judged.length ? 'critical' : undefined}
          />
        </Card>
        <Card>
          <Stat
            label={<Term id="agent">에이전트</Term>}
            value={agents.data ? `${online}/${agentList.length}` : '–'}
            hint="연결됨 / 전체"
            tone={agents.data && agentList.length > 0 && online === 0 ? 'critical' : undefined}
          />
        </Card>
        <Card>
          <Stat label="예정" value={scheduled.data ? fmtInt(scheduled.data.total) : '–'} hint={upcoming[0]?.scheduled_at_unix_ms ? `다음 ${until(upcoming[0].scheduled_at_unix_ms)}` : '예약 없음'} />
        </Card>
      </div>

      <div className="home__grid">
        <div className="home__col">
          <Card title="실행 중" actions={running.data?.total ? <Link to="/tests" className="home__more">전체 보기</Link> : undefined}>
            {running.isPending ? (
              <Empty>불러오는 중…</Empty>
            ) : !running.data?.items.length ? (
              <Empty>
                지금 실행 중인 테스트가 없습니다. <Link to="/tests/new">새 테스트</Link>를 만들거나 아래 준비된 테스트를 실행해 보세요.
              </Empty>
            ) : (
              <ul className="home-list">
                {running.data.items.map((t) => (
                  <li key={t.id} className="home-list__row">
                    <StatusBadge status={t.status} />
                    <div className="home-list__main">
                      <Link to={`/tests/${t.id}`}>{t.name}</Link>
                      <span className="home-list__meta">
                        vuser {fmtInt(vusers(t))} · {t.started_at_unix_ms ? `${ago(t.started_at_unix_ms)} 시작` : '준비 중'}
                      </span>
                    </div>
                    <Link to={`/tests/${t.id}`} className="btn btn--sm">
                      실시간 보기
                    </Link>
                    <StopTestButton id={t.id} disabled={t.status === 'stopping'} size="sm" />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="최근 결과" sub="끝난 테스트를 목표(SLO)와 비교한 판정" actions={<Link to="/tests" className="home__more">테스트 목록</Link>}>
            {recent.isPending ? (
              <Empty>불러오는 중…</Empty>
            ) : !lastRuns.length ? (
              <Empty>아직 끝난 테스트가 없습니다.</Empty>
            ) : (
              <div className="table-wrap">
                <table className="table home-recent">
                  <thead>
                    <tr>
                      <th>판정</th>
                      <th>이름</th>
                      <th className="num"><Term id="tps">TPS</Term></th>
                      <th className="num"><Term id="p95">p95</Term></th>
                      <th className="num"><Term id="error-rate">에러율</Term></th>
                      <th>시작</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lastRuns.map((t) => (
                      <RecentRow key={t.id} t={t} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <div className="home__col">
          <Card title="다음 할 일">
            {!upcoming.length && !readyItems.length ? (
              <Empty>예약되거나 실행을 기다리는 테스트가 없습니다.</Empty>
            ) : (
              <ul className="home-list">
                {upcoming.map((t) => (
                  <li key={t.id} className="home-list__row">
                    <StatusBadge status={t.status} />
                    <div className="home-list__main">
                      <Link to={`/tests/${t.id}`}>{t.name}</Link>
                      <span className="home-list__meta">{t.scheduled_at_unix_ms ? `${until(t.scheduled_at_unix_ms)} · ${fmtDateTime(t.scheduled_at_unix_ms)}` : '예약'}</span>
                    </div>
                  </li>
                ))}
                {readyItems.map((t) => (
                  <li key={t.id} className="home-list__row">
                    <StatusBadge status={t.status} />
                    <div className="home-list__main">
                      <Link to={`/tests/${t.id}`}>{t.name}</Link>
                      <span className="home-list__meta">저장만 함 · vuser {fmtInt(vusers(t))}</span>
                    </div>
                    <RunTestButton id={t.id} size="sm" />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="에이전트" actions={<Link to="/agents" className="home__more">관리</Link>}>
            <AgentSummary agents={agentList} loading={agents.isPending} />
          </Card>

          <Card title="바로 가기">
            <nav className="home-shortcuts" aria-label="바로 가기">
              <Link to="/tests/new">
                <strong>새 테스트</strong>
                <span>스크립트와 vuser 수를 정해 부하를 겁니다</span>
                <kbd>N</kbd>
              </Link>
              <Link to="/scripts">
                <strong>스크립트</strong>
                <span>Lua 시나리오를 만들고 검증합니다</span>
              </Link>
              <Link to="/glossary">
                <strong>용어 사전</strong>
                <span>TPS, p95, ramp-up 같은 용어를 풀어 봅니다</span>
              </Link>
            </nav>
          </Card>
        </div>
      </div>
    </main>
  )
}

function RecentRow({ t }: { t: TestRunSummary }) {
  const s = t.summary
  const v = summaryVerdict(t)
  const errRate = s ? ratio(s.errors, s.requests) : 0
  return (
    <tr>
      <td>{t.status === 'failed' && !s ? <StatusBadge status="failed" /> : v ? <VerdictBadge verdict={v} /> : <StatusBadge status={t.status} />}</td>
      <td className="home-recent__name">
        <Link to={`/tests/${t.id}`}>{t.name}</Link>
        {t.status === 'stopped' && <span className="home-list__meta"> · 중간에 중지됨</span>}
      </td>
      <td className="num">{s ? fmtCompact(s.rps) : '-'}</td>
      <td className="num">{s ? fmtMs(s.p95_ms) : '-'}</td>
      <td className="num" style={errRate >= 0.01 ? { color: 'var(--critical-text)' } : undefined}>
        {s ? fmtPct(errRate) : '-'}
      </td>
      <td className="nowrap">{ago(t.started_at_unix_ms ?? t.created_at_unix_ms)}</td>
    </tr>
  )
}

const ORDER: AgentState[] = ['busy', 'ready', 'updating', 'offline']

function AgentSummary({ agents, loading }: { agents: Agent[]; loading: boolean }) {
  if (loading) return <Empty>불러오는 중…</Empty>
  if (!agents.length)
    return (
      <Empty>
        연결된 에이전트가 없습니다. <Link to="/agents">에이전트 화면</Link>에서 붙이는 방법을 확인하세요.
      </Empty>
    )
  const pending = agents.filter((a) => !a.approved).length
  return (
    <div className="home-agents">
      <ul className="home-agents__counts">
        {ORDER.map((st) => {
          const n = agents.filter((a) => a.state === st).length
          return n ? (
            <li key={st}>
              <AgentStateBadge state={st} />
              <span>{n}대</span>
            </li>
          ) : null
        })}
      </ul>
      {pending > 0 && (
        <p className="home-list__meta">
          승인을 기다리는 에이전트 {pending}대 · <Link to="/agents">승인하기</Link>
        </p>
      )}
    </div>
  )
}

/** 테스트가 하나도 없을 때: 처음 해야 할 일 3단계 */
function GettingStarted() {
  return (
    <Card title="처음 오셨나요?" sub="세 단계면 첫 부하 테스트 결과를 볼 수 있습니다">
      <div className="home-start">
        <ol>
          <li>
            <Link to="/scripts">스크립트 만들기</Link>
            <span>요청을 보낼 주소와 확인할 내용을 Lua 로 적습니다. 템플릿에서 시작하면 됩니다.</span>
          </li>
          <li>
            <Link to="/tests/new">테스트 만들기</Link>
            <span>에이전트 수, vuser 수, 시간, 목표(에러율·p95)를 정해 저장하거나 바로 실행합니다.</span>
          </li>
          <li>
            <Link to="/tests">결과 보기</Link>
            <span>실시간 그래프를 보고, 끝나면 목표 통과 여부를 맨 위에서 확인합니다.</span>
          </li>
        </ol>
      </div>
    </Card>
  )
}
