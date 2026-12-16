import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { TestRun } from '@/shared/api'
import { ConfigSummary, explainFailure } from '@/entities/test-run'
import { useStartTest } from '@/features/start-test'
import { Alert, Button, Card } from '@/shared/ui'
import { fmtDateTime } from '@/shared/lib'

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
