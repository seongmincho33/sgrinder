import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { defaultTestConfig, type TestConfig, type TestRun } from '@/shared/api'
import { useAgents } from '@/entities/agent'
import { useScriptFile, useScripts } from '@/entities/script'
import { RampUpPreview, TestConfigForm, validateConfig } from '@/features/configure-test'
import { useStartTest } from '@/features/start-test'
import { useValidateScript, ValidationLog } from '@/features/validate-script'
import { Alert, Button, Card, CodeEditor, Field, Labeled, Term } from '@/shared/ui'
import { fmtDateTime, fmtInt, parseDurationSecs, fmtClock } from '@/shared/lib'
import './test-composer.css'

const pad = (n: number) => String(n).padStart(2, '0')
const toLocalInput = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const fromNow = (ms: number) => {
  const m = Math.round((ms - Date.now()) / 60_000)
  if (m < 1) return '곧'
  if (m < 60) return `${m}분 뒤`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h}시간 ${m % 60}분 뒤` : `${Math.floor(h / 24)}일 뒤`
}

/** 칸 이름 → 사람이 읽는 이름 (오류 목록용) */
const FIELD_NAME: Record<string, string> = {
  script: '스크립트',
  agents: '에이전트',
  vusers: 'vuser',
  duration: '테스트 시간',
  iterations: '반복 횟수',
  hosts: '대상 호스트',
  rampStep: '램프업 단계',
  rampInitial: '처음 vuser',
  rampInterval: '단계 간격',
  rampSleep: '첫 대기 시간',
  sampling: '샘플링 간격',
  ignore: '무시할 샘플',
  timeout: '요청 타임아웃',
  graceful: 'graceful stop',
  sloErr: '목표 에러율',
  sloP95: '목표 p95',
  sloTps: '목표 TPS',
}

/** 왼쪽에서 차례로 채우고, 오른쪽 요약에서 확인하고 시작합니다. 요약과 시작 버튼은 스크롤해도 보입니다. */
export function TestComposer({ from, script }: { from?: TestRun; script?: string }) {
  const nav = useNavigate()
  const scripts = useScripts()
  const agents = useAgents(5000)
  const [name, setName] = useState(from ? `${from.name} (복제)` : '')
  const [tags, setTags] = useState(from?.tags.join(', ') ?? '')
  const [description, setDescription] = useState(from?.description ?? '')
  const [draft, setDraft] = useState<TestConfig>(() => from?.config ?? defaultTestConfig(script ?? ''))
  const [when, setWhen] = useState<'now' | 'later'>('now')
  const [at, setAt] = useState(() => toLocalInput(Date.now() + 3_600_000))
  const [touched, setTouched] = useState(false)
  const agentsTouched = useRef(!!from)
  const start = useStartTest()
  const validate = useValidateScript()
  const form = useRef<HTMLDivElement>(null)
  // 스크립트를 아직 안 골랐으면 첫 번째 스크립트를 씀
  const firstScript = scripts.data?.find((s) => s.kind === 'file' && s.path.endsWith('.lua'))?.path ?? ''
  const config = draft.script_path ? draft : { ...draft, script_path: firstScript }
  const file = useScriptFile(config.script_path || null, config.script_revision ?? undefined)

  const free = agents.data
    ? agents.data.filter((a) => a.approved && a.state === 'ready' && (!config.region || a.region === config.region)).length
    : null
  // 새 테스트의 에이전트 수는 지금 쓸 수 있는 대수로 시작 (사용자가 바꾸면 그대로 둠)
  useEffect(() => {
    if (!agentsTouched.current && free && free > 0) setDraft((d) => ({ ...d, agents: free }))
  }, [free])
  const setConfig = (c: TestConfig) => {
    if (c.agents !== config.agents) agentsTouched.current = true
    setDraft(c)
  }

  const errors = touched ? validateConfig(config, null) : {}
  const errorKeys = Object.keys(errors)
  const scheduledAt = when === 'later' ? new Date(at).getTime() : null
  const [scheduleError, setScheduleError] = useState<string | null>(null)

  const focusFirstError = () =>
    requestAnimationFrame(() => {
      const el = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
      if (!el) return
      el.closest('details')?.setAttribute('open', '')
      el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      el.focus({ preventScroll: true })
    })

  const onStart = () => {
    setTouched(true)
    const badTime = when === 'later' && !(scheduledAt && scheduledAt > Date.now())
    setScheduleError(badTime ? '지금보다 뒤 시각을 고르세요' : null)
    if (Object.keys(validateConfig(config, null)).length || badTime) {
      focusFirstError()
      return
    }
    start.mutate(
      {
        name: name.trim() || '이름 없는 테스트',
        description: description.trim(),
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
        config,
        scheduled_at_unix_ms: scheduledAt,
      },
      { onSuccess: (t) => nav(`/tests/${t.id}`) },
    )
  }

  const totalVusers = config.agents * config.vusers_per_agent
  const secs = config.threshold === 'duration' ? parseDurationSecs(config.duration) : 0
  const slo = config.slo
  const sloText = [
    slo?.max_error_rate_pct != null && `에러율 ≤ ${slo.max_error_rate_pct}%`,
    slo?.max_p95_ms != null && `p95 ≤ ${fmtInt(slo.max_p95_ms)}ms`,
    slo?.min_tps != null && `TPS ≥ ${fmtInt(slo.min_tps)}`,
  ].filter(Boolean)

  return (
    <div className="composer">
      <div className="composer__main" ref={form}>
        <Card>
          <div className="form-grid" style={{ gridTemplateColumns: '2fr 1fr' }}>
            <Field label="테스트 이름" value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 주문 API 피크 부하" />
            <Field label="태그" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="쉼표로 구분: order, peak" />
          </div>
          <details className="advanced" style={{ marginTop: 8 }} open={!!description || undefined}>
            <summary>설명 추가</summary>
            <Labeled label="설명">
              <textarea className="input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
            </Labeled>
          </details>
        </Card>

        <TestConfigForm value={config} onChange={setConfig} errors={errors} />

        <Card
          title={<><Term id="script">스크립트</Term> 내용 · <Term id="validation">검증</Term></>}
          sub={config.script_path ? `${config.script_path} @ ${file.data ? `r${file.data.revision}` : '…'} · vuser 1명으로 한 번 돌려 봅니다` : '스크립트를 고르세요'}
          actions={
            <Button
              size="sm"
              disabled={!file.data || validate.isPending}
              onClick={() => file.data && validate.mutate({ content: file.data.content, hosts: config.target_hosts })}
            >
              {validate.isPending ? '검증 중…' : '스크립트 검증'}
            </Button>
          }
        >
          <details className="advanced">
            <summary>내용 보기</summary>
            {file.data && <CodeEditor value={file.data.content} onChange={() => {}} readOnly height={320} />}
          </details>
          <div style={{ marginTop: 8 }}>
            <ValidationLog result={validate.data} error={validate.error} />
          </div>
        </Card>
      </div>

      <aside className="composer__side" aria-label="요약과 시작">
        <Card title="요약">
          <dl className="composer__summary">
            <div>
              <dt>규모</dt>
              <dd>
                <strong>vuser {fmtInt(totalVusers)}명</strong>
                <span>에이전트 {config.agents}대 × {fmtInt(config.vusers_per_agent)}명</span>
              </dd>
            </div>
            <div>
              <dt>시간</dt>
              <dd>
                <strong>{config.threshold === 'duration' ? (secs ? fmtClock(secs) : '-') : `vuser당 ${config.iterations ?? '-'}회`}</strong>
                <span>{config.ramp_up.enabled ? '램프업 사용' : '램프업 없이 한 번에'}</span>
              </dd>
            </div>
            <div>
              <dt>목표</dt>
              <dd>{sloText.length ? sloText.join(' · ') : <span>정하지 않음 (판정 없음)</span>}</dd>
            </div>
          </dl>
          <p className="card__sub" style={{ margin: '10px 0 2px' }}>
            예상 vuser 추이{config.safe_distribution ? ' (에이전트 순차 시작 포함)' : ''}
          </p>
          <RampUpPreview config={config} />
        </Card>

        <Card title={<>실행 시각</>}>
          <div style={{ display: 'grid', gap: 8 }}>
            <div className="toolbar">
              <label className="checkbox">
                <input type="radio" name="when" checked={when === 'now'} onChange={() => setWhen('now')} />
                바로 시작
              </label>
              <label className="checkbox">
                <input type="radio" name="when" checked={when === 'later'} onChange={() => setWhen('later')} />
                <Term id="schedule">예약</Term>
              </label>
            </div>
            {when === 'later' && (
              <>
                <input className="input" type="datetime-local" lang="ko" value={at} aria-label="예약 시각" aria-invalid={!!(touched && scheduleError)} onChange={(e) => setAt(e.target.value)} />
                <span className="field__hint">
                  {scheduledAt && Number.isFinite(scheduledAt) ? `${fmtDateTime(scheduledAt)} · ${fromNow(scheduledAt)}` : ''}
                </span>
                {touched && scheduleError && <span className="field__error">{scheduleError}</span>}
              </>
            )}
          </div>
        </Card>

        {free !== null && config.agents > free && (
          <Alert tone="critical">지금 쓸 수 있는 에이전트는 {free}대입니다. 이대로 시작하면 실패합니다. 예약하거나 에이전트 수를 줄이세요.</Alert>
        )}
        {start.error && <Alert tone="critical">{start.error.message}</Alert>}
        {touched && errorKeys.length > 0 && (
          <Alert tone="critical">
            고칠 곳 {errorKeys.length}개:{' '}
            {errorKeys.map((k, i) => (
              <span key={k}>
                {i > 0 && ', '}
                <button type="button" className="link-btn" onClick={focusFirstError}>
                  {FIELD_NAME[k] ?? k}
                </button>
              </span>
            ))}
          </Alert>
        )}

        <Button variant="primary" className="composer__cta" onClick={onStart} disabled={start.isPending}>
          {start.isPending ? '저장하는 중…' : when === 'later' ? '저장하고 예약' : `vuser ${fmtInt(totalVusers)}명으로 시작`}
        </Button>
        <p className="composer__legal">본인이 소유했거나 부하 테스트 허가를 받은 서버에만 부하를 주세요.</p>
      </aside>
    </div>
  )
}
