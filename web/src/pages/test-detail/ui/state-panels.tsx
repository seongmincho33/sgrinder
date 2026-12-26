import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { TestRun } from '@/shared/api'
import { ConfigSummary, explainFailure } from '@/entities/test-run'
import { useRunTest, useStartTest } from '@/features/start-test'
import { tr, tx } from '@/shared/i18n'
import { Alert, Button, Card, Term } from '@/shared/ui'
import { fmtClock, fmtDateTime, fmtInt, parseDurationSecs } from '@/shared/lib'

/** A test that could not start: the cause in plain words, and what can be done right away. */
export function FailurePanel({ test, error }: { test: TestRun; error: string | null }) {
  const f = explainFailure(error)
  const nav = useNavigate()
  const start = useStartTest()
  const rerun = () =>
    start.mutate(
      { name: test.name, description: test.description, tags: test.tags, config: test.config, scheduled_at_unix_ms: null },
      { onSuccess: (t) => nav(`/tests/${t.id}`) },
    )
  const scriptPath = f?.path ?? test.config.script_path
  return (
    <Card>
      <div className="failure" data-ui="failure">
        <h2 className="section-head">{tx('testDetail.theTestCouldntStart')}</h2>
        {f?.hint && <p className="failure__hint">{f.hint}</p>}
        {f && (
          <div className="failure__raw">
            {f.path && (
              <span className="failure__loc">
                {f.path}
                {f.line ? tx('testDetail.lineLine', { line: f.line }) : ''}
              </span>
            )}
            <pre>{f.message}</pre>
          </div>
        )}
        <div className="toolbar">
          <Link className="btn btn--primary" data-ui="failure-open-script" to={`/scripts/edit?path=${encodeURIComponent(scriptPath)}${f?.line ? `&line=${f.line}` : ''}`}>
            {f?.line ? tx('testDetail.openScriptAtLine', { line: f.line }) : tx('common.openScript')}
          </Link>
          <Button data-ui="test-run-again" onClick={rerun} disabled={start.isPending}>
            {start.isPending ? tx('common.starting') : tx('testDetail.runAgainWithTheSame')}
          </Button>
          <Link className="btn btn--ghost" to={`/tests/new?from=${test.id}`}>{tx('testDetail.changeSettingsAndRunAgain')}</Link>
        </div>
        {start.error && <Alert tone="critical">{start.error.message}</Alert>}
      </div>
    </Card>
  )
}

const until = (ms: number) => {
  const s = Math.max(0, Math.round((ms - Date.now()) / 1000))
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d) return tx('testDetail.inDH', { d, h })
  if (h) return tx('testDetail.inHMin', { h, m })
  if (m) return tx('testDetail.inMinS', { m, s: s % 60 })
  return tx('testDetail.inS', { s })
}

/** A scheduled test: when it starts and what it runs. */
export function ScheduledPanel({ test }: { test: TestRun }) {
  const at = test.scheduled_at_unix_ms
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [])
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Card>
        <div className="scheduled">
          <div>
            <div className="card__sub">{tx('testDetail.timeUntilStart')}</div>
            <div className="scheduled__count">{at ? until(at) : '-'}</div>
            <div className="card__sub">{at ? tx('testDetail.startsAutomaticallyAt', { time: fmtDateTime(at) }) : ''}</div>
          </div>
          <p className="card__sub" style={{ margin: 0, maxWidth: 420 }}>{tx('testDetail.atLeastApprovedAgentsMust', { n: test.config.agents })}</p>
        </div>
      </Card>
      <Card title={tx('testDetail.settingsToRun')}>
        <ConfigSummary config={test.config} revision={test.script_revision} />
      </Card>
    </div>
  )
}

const pad = (n: number) => String(n).padStart(2, '0')
const toLocalInput = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** A test that was only saved: check the settings once more, then run or schedule it. */
export function ReadyPanel({ test, onStarted }: { test: TestRun; onStarted: () => void }) {
  const run = useRunTest()
  const [scheduling, setScheduling] = useState(false)
  const [openedAt] = useState(() => Date.now())
  const [at, setAt] = useState(() => toLocalInput(Date.now() + 3_600_000))
  const c = test.config
  const total = c.agents * c.vusers_per_agent
  const secs = c.threshold === 'duration' ? parseDurationSecs(c.duration) : 0
  const atMs = new Date(at).getTime()
  const badAt = !(Number.isFinite(atMs) && atMs > openedAt)
  const go = (scheduledAt: number | null) => run.mutate({ id: test.id, scheduledAt }, { onSuccess: onStarted })
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Card>
        <div className="ready">
          <div>
            <h2 className="section-head">{tx('testDetail.savedNotRunYet')}</h2>
            <p className="card__sub" style={{ margin: '4px 0 0' }}>{tx('testDetail.vusersAgents', { total: fmtInt(total), n: c.agents, vusers: fmtInt(c.vusers_per_agent), threshold: c.threshold === 'duration' ? (secs ? fmtClock(secs) : '-') : tx('common.iterationsPerVuser', { n: c.iterations ?? '-' }), script: c.script_path })}</p>
          </div>
          <div className="toolbar ready__actions">
            <Button variant="primary" className="ready__run" data-ui="test-run" disabled={run.isPending} onClick={() => go(null)}>
              {run.isPending ? tx('common.starting') : tx('testDetail.runWithVusers', { n: fmtInt(total) })}
            </Button>
            <Button data-ui="test-schedule-open" data-ui-press aria-expanded={scheduling} onClick={() => setScheduling(!scheduling)}>{tr('testDetail.runLater', { term: <Term id="schedule">{tx('testDetail.schedule')}</Term> })}</Button>
          </div>
        </div>
        {scheduling && (
          <div className="toolbar ready__schedule">
            <input className="input" data-ui="test-schedule-time" type="datetime-local" lang="ko" value={at} aria-label={tx('testDetail.scheduledTime')} aria-invalid={badAt} onChange={(e) => setAt(e.target.value)} />
            <Button data-ui="test-schedule" disabled={badAt || run.isPending} onClick={() => go(atMs)}>
              {badAt ? tx('testDetail.chooseATimeInThe') : tx('testDetail.scheduleFor', { time: fmtDateTime(atMs) })}
            </Button>
          </div>
        )}
        {run.error && <Alert tone="critical">{run.error.message}</Alert>}
        <p className="ready__legal">{tx('common.onlyLoadTestServersYou')}</p>
      </Card>
      <Card title={tx('testDetail.settingsToRun')}>
        <ConfigSummary config={test.config} revision={test.script_revision} />
      </Card>
    </div>
  )
}
