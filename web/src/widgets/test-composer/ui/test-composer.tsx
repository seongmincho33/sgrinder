import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { defaultTestConfig, type TestConfig, type TestRun } from '@/shared/api'
import { useAgents } from '@/entities/agent'
import { useScriptFile, useScripts } from '@/entities/script'
import { capacityWarnings, RampUpPreview, TestConfigForm, validateConfig } from '@/features/configure-test'
import { useScriptRuns, useTest } from '@/entities/test-run'
import { useRunTest, useStartTest, useUpdateTest } from '@/features/start-test'
import { useValidateScript, ValidationLog } from '@/features/validate-script'
import { Alert, Button, Card, CodeEditor, Field, Labeled, Term } from '@/shared/ui'
import { fmtInt, parseDurationSecs, fmtClock } from '@/shared/lib'
import './test-composer.css'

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
  rate: '초당 반복 수',
  abortWindow: '자동 중지 판단 구간',
  env: '스크립트 변수',
}

/**
 * 왼쪽에서 차례로 채우고, 오른쪽 요약에서 확인하고 저장합니다. 요약과 버튼은 스크롤해도 보입니다.
 * 기본 동작은 "저장"(준비됨) → 테스트 화면에서 실행/예약. 익숙한 사람은 "저장하고 바로 실행".
 * edit 를 주면 저장만 해 둔 테스트를 고칩니다.
 */
export function TestComposer({ from, edit, script }: { from?: TestRun; edit?: TestRun; script?: string }) {
  const base = edit ?? from
  const nav = useNavigate()
  const scripts = useScripts()
  const agents = useAgents(5000)
  const [name, setName] = useState(edit ? edit.name : from ? `${from.name} (복제)` : '')
  const [tags, setTags] = useState(base?.tags.join(', ') ?? '')
  const [description, setDescription] = useState(base?.description ?? '')
  const [draft, setDraft] = useState<TestConfig>(() => base?.config ?? defaultTestConfig(script ?? ''))
  const [touched, setTouched] = useState(false)
  const agentsTouched = useRef(!!base)
  const start = useStartTest()
  const update = useUpdateTest()
  const runSaved = useRunTest()
  const pending = start.isPending || update.isPending || runSaved.isPending
  const mutationError = start.error ?? update.error ?? runSaved.error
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

  // 같은 스크립트로 돌린 직전 테스트: 풀 크기·에이전트 포화 경고에 씀
  const runs = useScriptRuns(config.script_path || null, 1)
  const prevId = runs.data?.items.find((r) => r.id !== edit?.id)?.id
  const prev = useTest(prevId)
  const warnings = capacityWarnings(
    config,
    agents.data,
    prev.data?.report ? { name: prev.data.name, config: prev.data.config, report: prev.data.report } : null,
  )

  const errors = touched ? validateConfig(config, null) : {}
  const errorKeys = Object.keys(errors)

  const focusFirstError = () =>
    requestAnimationFrame(() => {
      const el = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
      if (!el) return
      el.closest('details')?.setAttribute('open', '')
      el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      el.focus({ preventScroll: true })
    })

  const save = (run: boolean) => {
    setTouched(true)
    if (Object.keys(validateConfig(config, null)).length) {
      focusFirstError()
      return
    }
    const req = {
      name: name.trim() || '이름 없는 테스트',
      description: description.trim(),
      tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
      config,
      scheduled_at_unix_ms: null,
    }
    const open = (id: string) => nav(`/tests/${id}`)
    if (edit) {
      update.mutate(
        { id: edit.id, req },
        { onSuccess: (t) => (run ? runSaved.mutate({ id: t.id }, { onSuccess: () => open(t.id) }) : open(t.id)) },
      )
    } else {
      start.mutate({ ...req, start: run }, { onSuccess: (t) => open(t.id) })
    }
  }

  const rate = config.load_model === 'rate'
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
              onClick={() =>
                file.data &&
                validate.mutate({ content: file.data.content, hosts: config.target_hosts, path: config.script_path, env: config.env })
              }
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

      <aside className="composer__side" aria-label="요약과 저장">
        <Card title="요약">
          <dl className="composer__summary">
            <div>
              <dt>규모</dt>
              <dd>
                {rate ? (
                  <>
                    <strong>초당 {fmtInt(config.rate ?? 0)}회</strong>
                    <span>에이전트 {config.agents}대 · 최대 vuser {fmtInt(totalVusers)}명</span>
                  </>
                ) : (
                  <>
                    <strong>vuser {fmtInt(totalVusers)}명</strong>
                    <span>에이전트 {config.agents}대 × {fmtInt(config.vusers_per_agent)}명</span>
                  </>
                )}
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
              <dd>
                {sloText.length ? sloText.join(' · ') : <span>정하지 않음 (판정 없음)</span>}
                {slo?.abort_on_breach && <span>최근 {slo.abort_window_secs ?? 10}초 기준으로 넘으면 자동 중지</span>}
              </dd>
            </div>
          </dl>
          <p className="card__sub" style={{ margin: '10px 0 2px' }}>
            {rate ? '예상 초당 반복 추이' : '예상 vuser 추이'}{!rate && config.safe_distribution ? ' (에이전트 순차 시작 포함)' : ''}
          </p>
          <RampUpPreview config={config} />
        </Card>

        {free !== null && config.agents > free && (
          <Alert tone="critical">지금 쓸 수 있는 에이전트는 {free}대입니다. 바로 실행하면 실패합니다. 저장해 두고 나중에 실행하거나 에이전트 수를 줄이세요.</Alert>
        )}
        {warnings.map((w, i) => (
          <Alert key={i} tone={w.tone}>
            {w.text}
          </Alert>
        ))}
        {mutationError && <Alert tone="critical">{mutationError.message}</Alert>}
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

        <Button variant="primary" className="composer__cta" onClick={() => save(false)} disabled={pending}>
          {pending ? '저장하는 중…' : edit ? '변경 저장' : '저장'}
        </Button>
        <Button className="composer__cta composer__cta--run" onClick={() => save(true)} disabled={pending}>
          저장하고 바로 실행 · {rate ? `초당 ${fmtInt(config.rate ?? 0)}회` : `vuser ${fmtInt(totalVusers)}명`}
        </Button>
        <p className="composer__hint">저장하면 테스트 화면에서 설정을 한 번 더 보고 실행하거나 예약할 수 있습니다.</p>
        <p className="composer__legal">본인이 소유했거나 부하 테스트 허가를 받은 서버에만 부하를 주세요.</p>
      </aside>
    </div>
  )
}
