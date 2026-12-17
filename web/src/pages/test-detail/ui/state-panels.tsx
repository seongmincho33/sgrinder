import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { TestRun } from '@/shared/api'
import { ConfigSummary, explainFailure } from '@/entities/test-run'
import { useRunTest, useStartTest } from '@/features/start-test'
import { Alert, Button, Card, Term } from '@/shared/ui'
import { fmtClock, fmtDateTime, fmtInt, parseDurationSecs } from '@/shared/lib'

/** 시작하지 못한 테스트: 원인을 쉬운 말로, 그리고 바로 할 수 있는 다음 행동. */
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
      <div className="failure">
        <h2 className="section-head">테스트를 시작하지 못했습니다</h2>
        {f?.hint && <p className="failure__hint">{f.hint}</p>}
        {f && (
          <div className="failure__raw">
            {f.path && (
              <span className="failure__loc">
                {f.path}
                {f.line ? ` ${f.line}번째 줄` : ''}
              </span>
            )}
            <pre>{f.message}</pre>
          </div>
        )}
        <div className="toolbar">
          <Link className="btn btn--primary" to={`/scripts/edit?path=${encodeURIComponent(scriptPath)}${f?.line ? `&line=${f.line}` : ''}`}>
            {f?.line ? `스크립트 ${f.line}번째 줄 열기` : '스크립트 열기'}
          </Link>
          <Button onClick={rerun} disabled={start.isPending}>
            {start.isPending ? '시작하는 중…' : '같은 설정으로 다시 실행'}
          </Button>
          <Link className="btn btn--ghost" to={`/tests/new?from=${test.id}`}>
            설정 바꿔서 다시 실행
          </Link>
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
  if (d) return `${d}일 ${h}시간 뒤`
  if (h) return `${h}시간 ${m}분 뒤`
  if (m) return `${m}분 ${s % 60}초 뒤`
  return `${s}초 뒤`
}

/** 예약된 테스트: 언제 시작하는지와 무엇을 돌릴지. */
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
            <div className="card__sub">시작까지</div>
            <div className="scheduled__count">{at ? until(at) : '-'}</div>
            <div className="card__sub">{at ? `${fmtDateTime(at)} 에 자동으로 시작합니다` : ''}</div>
          </div>
          <p className="card__sub" style={{ margin: 0, maxWidth: 420 }}>
            시작 시각에 승인된 에이전트가 {test.config.agents}대 이상 비어 있어야 합니다. 모자라면 시작하지 못하고 실패로 남습니다.
          </p>
        </div>
      </Card>
      <Card title="실행할 설정">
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

/** 저장만 한 테스트: 설정을 한 번 더 보고 실행하거나 예약. */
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
            <h2 className="section-head">저장됨 · 아직 실행하지 않았습니다</h2>
            <p className="card__sub" style={{ margin: '4px 0 0' }}>
              vuser {fmtInt(total)}명 (에이전트 {c.agents}대 × {fmtInt(c.vusers_per_agent)}명) ·{' '}
              {c.threshold === 'duration' ? (secs ? fmtClock(secs) : '-') : `vuser당 ${c.iterations ?? '-'}회`} · {c.script_path}
            </p>
          </div>
          <div className="toolbar ready__actions">
            <Button variant="primary" className="ready__run" disabled={run.isPending} onClick={() => go(null)}>
              {run.isPending ? '시작하는 중…' : `vuser ${fmtInt(total)}명으로 실행`}
            </Button>
            <Button aria-expanded={scheduling} onClick={() => setScheduling(!scheduling)}>
              나중에 실행 (<Term id="schedule">예약</Term>)
            </Button>
          </div>
        </div>
        {scheduling && (
          <div className="toolbar ready__schedule">
            <input className="input" type="datetime-local" lang="ko" value={at} aria-label="예약 시각" aria-invalid={badAt} onChange={(e) => setAt(e.target.value)} />
            <Button disabled={badAt || run.isPending} onClick={() => go(atMs)}>
              {badAt ? '지금보다 뒤 시각을 고르세요' : `${fmtDateTime(atMs)} 에 예약`}
            </Button>
          </div>
        )}
        {run.error && <Alert tone="critical">{run.error.message}</Alert>}
        <p className="ready__legal">본인이 소유했거나 부하 테스트 허가를 받은 서버에만 부하를 주세요.</p>
      </Card>
      <Card title="실행할 설정">
        <ConfigSummary config={test.config} revision={test.script_revision} />
      </Card>
    </div>
  )
}
