import { Link } from 'react-router'
import type { Agent, AgentState, TestRunSummary } from '@/shared/api'
import { StatusBadge, summaryVerdict, useTestList, VerdictBadge } from '@/entities/test-run'
import { AgentStateBadge, useAgents } from '@/entities/agent'
import { RunTestButton } from '@/features/start-test'
import { TUTORIAL_LINK } from '@/features/tutorial'
import { StopTestButton } from '@/features/stop-test'
import { tr, tx } from '@/shared/i18n'
import { Alert, Card, Empty, Stat, Term } from '@/shared/ui'
import { fmtCompact, fmtDateTime, fmtInt, fmtMs, fmtPct, ratio } from '@/shared/lib'
import './home-page.css'

const DONE = new Set(['finished', 'stopped', 'failed'])
const RECENT = 6

/** Relative time, such as minutes ago (home is about "now", so it is easier to read than a clock time) */
function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (s < 60) return tx('home.justNow')
  if (s < 3600) return tx('home.minAgo', { n: Math.floor(s / 60) })
  if (s < 86400) return tx('home.hAgo', { n: Math.floor(s / 3600) })
  if (s < 86400 * 7) return tx('home.daysAgo', { n: Math.floor(s / 86400) })
  return fmtDateTime(ms)
}

function until(ms: number): string {
  const s = Math.round((ms - Date.now()) / 1000)
  if (s <= 60) return tx('home.soon')
  if (s < 3600) return tx('home.inMin', { n: Math.ceil(s / 60) })
  if (s < 86400) return tx('home.inH', { n: Math.round(s / 3600) })
  return fmtDateTime(ms)
}

const vusers = (t: TestRunSummary) => t.config.agents * t.config.vusers_per_agent

/**
 * Home: "what is running now, were the latest results fine, and what runs next" on one screen.
 * Each list leads to its own place (tests, agents).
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
          <h1>{tx('common.home')}</h1>
          <p className="home__lede">{tx('home.seeRunningTestsRecentResults')}</p>
        </div>
      </div>

      {err && <Alert tone="critical">{tx('home.couldntLoadTheOverview', { message: err.message })}</Alert>}

      {empty && <GettingStarted />}

      <div className="home__kpis">
        <Card>
          <Stat
            label={tx('common.running')}
            value={running.data ? fmtInt(running.data.total) : '–'}
            hint={running.data?.total ? tx('common.nVusers', { n: fmtInt((running.data.items ?? []).reduce((n, t) => n + vusers(t), 0)) }) : tx('home.idle')}
          />
        </Card>
        <Card>
          <Stat
            label={
              <>{tr('home.recentPassed', { term: <Term id="slo">{tx('common.goals')}</Term> })}</>
            }
            value={judged.length ? `${passed}/${judged.length}` : '–'}
            hint={judged.length ? tx('home.passRate', { pct: fmtPct(ratio(passed, judged.length)) }) : tx('home.noFinishedTests')}
            tone={judged.length && passed < judged.length ? 'critical' : undefined}
          />
        </Card>
        <Card>
          <Stat
            label={<Term id="agent">{tx('common.agents')}</Term>}
            value={agents.data ? `${online}/${agentList.length}` : '–'}
            hint={tx('home.connectedTotal')}
            tone={agents.data && agentList.length > 0 && online === 0 ? 'critical' : undefined}
          />
        </Card>
        <Card>
          <Stat label={tx('home.upcoming')} value={scheduled.data ? fmtInt(scheduled.data.total) : '–'} hint={upcoming[0]?.scheduled_at_unix_ms ? tx('home.nextWhen', { when: until(upcoming[0].scheduled_at_unix_ms) }) : tx('home.nothingScheduled')} />
        </Card>
      </div>

      <div className="home__grid">
        <div className="home__col">
          <Card title={tx('common.running')} actions={running.data?.total ? <Link to="/tests" className="home__more">{tx('home.viewAll')}</Link> : undefined}>
            {running.isPending ? (
              <Empty>{tx('common.loading')}</Empty>
            ) : !running.data?.items.length ? (
              <Empty>{tr('home.noTestsAreRunningCreate', { link: <Link to="/tests/new">{tx('home.newTest')}</Link> })}</Empty>
            ) : (
              <ul className="home-list">
                {running.data.items.map((t) => (
                  <li key={t.id} className="home-list__row">
                    <StatusBadge status={t.status} />
                    <div className="home-list__main">
                      <Link to={`/tests/${t.id}`}>{t.name}</Link>
                      <span className="home-list__meta">
                        vuser {fmtInt(vusers(t))} · {t.started_at_unix_ms ? tx('home.startedWhen', { when: ago(t.started_at_unix_ms) }) : tx('home.preparing')}
                      </span>
                    </div>
                    <Link to={`/tests/${t.id}`} className="btn btn--sm">{tx('home.watchLive')}</Link>
                    <StopTestButton id={t.id} disabled={t.status === 'stopping'} size="sm" />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={tx('home.recentResults')} sub={tx('home.finishedTestsJudgedAgainstTheir')} actions={<Link to="/tests" className="home__more">{tx('common.testList')}</Link>}>
            {recent.isPending ? (
              <Empty>{tx('common.loading')}</Empty>
            ) : !lastRuns.length ? (
              <Empty>{tx('home.noFinishedTestsYet')}</Empty>
            ) : (
              <div className="table-wrap">
                <table className="table home-recent">
                  <thead>
                    <tr>
                      <th>{tx('common.verdict')}</th>
                      <th>{tx('common.name')}</th>
                      <th className="num"><Term id="tps">TPS</Term></th>
                      <th className="num"><Term id="p95">p95</Term></th>
                      <th className="num"><Term id="error-rate">{tx('common.errorRate')}</Term></th>
                      <th>{tx('home.started')}</th>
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
          <Card title={tx('home.upNext')}>
            {!upcoming.length && !readyItems.length ? (
              <Empty>{tx('home.noTestsAreScheduledOr')}</Empty>
            ) : (
              <ul className="home-list">
                {upcoming.map((t) => (
                  <li key={t.id} className="home-list__row">
                    <StatusBadge status={t.status} />
                    <div className="home-list__main">
                      <Link to={`/tests/${t.id}`}>{t.name}</Link>
                      <span className="home-list__meta">{t.scheduled_at_unix_ms ? `${until(t.scheduled_at_unix_ms)} · ${fmtDateTime(t.scheduled_at_unix_ms)}` : tx('common.scheduled')}</span>
                    </div>
                  </li>
                ))}
                {readyItems.map((t) => (
                  <li key={t.id} className="home-list__row">
                    <StatusBadge status={t.status} />
                    <div className="home-list__main">
                      <Link to={`/tests/${t.id}`}>{t.name}</Link>
                      <span className="home-list__meta">{tx('home.savedOnlyVusers', { n: fmtInt(vusers(t)) })}</span>
                    </div>
                    <RunTestButton id={t.id} size="sm" />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={tx('common.agents')} actions={<Link to="/agents" className="home__more">{tx('home.manage')}</Link>}>
            <AgentSummary agents={agentList} loading={agents.isPending} />
          </Card>

          <Card title={tx('home.shortcuts')}>
            <nav className="home-shortcuts" aria-label={tx('home.shortcuts')}>
              <Link to="/tests/new">
                <strong>{tx('common.newTest')}</strong>
                <span>{tx('home.pickAScriptAndVusers')}</span>
                <kbd>N</kbd>
              </Link>
              <Link to="/scripts">
                <strong>{tx('common.scripts')}</strong>
                <span>{tx('home.createAndValidateLuaScenarios')}</span>
              </Link>
              <Link to="/glossary">
                <strong>{tx('common.glossary')}</strong>
                <span>{tx('home.plainExplanationsOfTpsP95')}</span>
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
        {t.status === 'stopped' && <span className="home-list__meta">{tx('home.stoppedMidway')}</span>}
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
  if (loading) return <Empty>{tx('common.loading')}</Empty>
  if (!agents.length)
    return (
      <Empty>{tr('home.noAgentsAreConnectedSee', { link: <Link to="/agents">{tx('home.agentsPage')}</Link> })}</Empty>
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
              <span>{tx('home.n', { n })}</span>
            </li>
          ) : null
        })}
      </ul>
      {pending > 0 && (
        <p className="home-list__meta">{tr('home.agentsWaitingForApproval', { n: pending, link: <Link to="/agents">{tx('home.approve')}</Link> })}</p>
      )}
    </div>
  )
}

/** When there are no tests at all: the first 3 steps */
function GettingStarted() {
  return (
    <Card title={tx('home.newHere')} sub={tx('home.threeStepsToYourFirst')}>
      <div className="home-start">
        <div className="home-start__tutorial">
          <Link to={TUTORIAL_LINK} className="btn btn--primary">{tx('tutorial.start')}</Link>
          <span>{tx('tutorial.startHint')}</span>
        </div>
        <ol>
          <li>
            <Link to="/scripts">{tx('home.createAScript')}</Link>
            <span>{tx('home.writeTheAddressToCall')} <Link to="/agents/discover">{tx('nearbyDiscovery.dontKnowAddress')}</Link></span>
          </li>
          <li>
            <Link to="/tests/new">{tx('home.createATest')}</Link>
            <span>{tx('home.setAgentsVusersDurationAnd')}</span>
          </li>
          <li>
            <Link to="/tests">{tx('home.seeTheResults')}</Link>
            <span>{tx('home.watchTheLiveChartsWhen')}</span>
          </li>
        </ol>
      </div>
    </Card>
  )
}
