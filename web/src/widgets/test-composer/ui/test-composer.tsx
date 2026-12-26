import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { defaultTestConfig, type TestConfig, type TestRun } from '@/shared/api'
import { useAgents } from '@/entities/agent'
import { useScriptFile, useScripts } from '@/entities/script'
import { capacityWarnings, RampUpPreview, TestConfigForm, validateConfig } from '@/features/configure-test'
import { applyPatch, loadShape, useScriptRuns, useTest, type TestPatch } from '@/entities/test-run'
import { useRunTest, useStartTest, useUpdateTest } from '@/features/start-test'
import { useValidateScript, ValidationLog } from '@/features/validate-script'
import { tr, tx } from '@/shared/i18n'
import { Alert, Button, Card, CodeEditor, Field, Labeled, Term } from '@/shared/ui'
import { fmtInt, parseDurationSecs, fmtClock } from '@/shared/lib'
import './test-composer.css'

/** 칸 이름 → 사람이 읽는 이름 (오류 목록용) */
const FIELD_NAME: Record<string, string> = {
  script: tx('common.script'),
  agents: tx('common.agents'),
  vusers: 'vuser',
  duration: tx('common.testDuration'),
  iterations: tx('common.iterations'),
  hosts: tx('common.targetHosts'),
  rampStep: tx('testComposer.rampUpSteps'),
  rampInitial: tx('testComposer.initialVusers'),
  rampInterval: tx('common.stepInterval'),
  rampSleep: tx('common.initialWait'),
  sampling: tx('common.samplingInterval'),
  ignore: tx('common.ignoredSamples'),
  timeout: tx('common.requestTimeout'),
  graceful: 'graceful stop',
  sloErr: tx('testComposer.errorRateGoal'),
  sloP95: tx('testComposer.p95Goal'),
  sloTps: tx('testComposer.tpsGoal'),
  rate: tx('testComposer.iterationsPerSecond'),
  abortWindow: tx('testComposer.autoStopWindow'),
  env: tx('common.scriptVariables'),
}

/** 주소로 미리 채워 두는 값 (/tests/new?script=…&vusers=5&duration=30s) */
export interface TestPreset {
  name?: string
  agents?: number
  vusers?: number
  duration?: string
}

/**
 * 왼쪽에서 차례로 채우고, 오른쪽 요약에서 확인하고 저장합니다. 요약과 버튼은 스크롤해도 보입니다.
 * 기본 동작은 "저장"(준비됨) → 테스트 화면에서 실행/예약. 익숙한 사람은 "저장하고 바로 실행".
 * edit 를 주면 저장만 해 둔 테스트를 고칩니다. patch 는 리포트가 제안한 다음 테스트에서 바꿀 값입니다.
 */
export function TestComposer({ from, edit, script, patch, preset }: { from?: TestRun; edit?: TestRun; script?: string; patch?: TestPatch; preset?: TestPreset }) {
  const base = edit ?? from
  const nav = useNavigate()
  const scripts = useScripts()
  const agents = useAgents(5000)
  const [name, setName] = useState(edit ? edit.name : from ? tx('testComposer.nameClone', { name: from.name }) : (preset?.name ?? ''))
  const [tags, setTags] = useState(base?.tags.join(', ') ?? '')
  const [description, setDescription] = useState(base?.description ?? '')
  const [draft, setDraft] = useState<TestConfig>(() => {
    if (base) return applyPatch(base.config, patch ?? {})
    const d = defaultTestConfig(script ?? '')
    return {
      ...d,
      agents: preset?.agents ?? d.agents,
      vusers_per_agent: preset?.vusers ?? d.vusers_per_agent,
      duration: preset?.duration ?? d.duration,
    }
  })
  const [touched, setTouched] = useState(false)
  const agentsTouched = useRef(!!base || preset?.agents !== undefined)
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
      name: name.trim() || tx('testComposer.untitledTest'),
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
    slo?.max_error_rate_pct != null && tx('testComposer.errorRate', { pct: slo.max_error_rate_pct }),
    slo?.max_p95_ms != null && `p95 ≤ ${fmtInt(slo.max_p95_ms)}ms`,
    slo?.min_tps != null && `TPS ≥ ${fmtInt(slo.min_tps)}`,
  ].filter(Boolean)

  return (
    <div className="composer" data-ui-form>
      <div className="composer__main" ref={form}>
        {from && patch && Object.keys(patch).length > 0 && (
          <Alert tone="info">{tx('insight.filledIn', { before: loadShape(from.config), after: loadShape(applyPatch(from.config, patch)) })}</Alert>
        )}
        <Card>
          <div className="form-grid" style={{ gridTemplateColumns: '2fr 1fr' }}>
            <Field data-ui="test-name" label={tx('testComposer.testName')} value={name} onChange={(e) => setName(e.target.value)} placeholder={tx('testComposer.forExampleOrdersApiPeak')} />
            <Field data-ui="test-tags" label={tx('common.tags')} value={tags} onChange={(e) => setTags(e.target.value)} placeholder={tx('testComposer.separatedByCommasOrderPeak')} />
          </div>
          <details className="advanced" style={{ marginTop: 8 }} open={!!description || undefined}>
            <summary>{tx('testComposer.addDescription')}</summary>
            <Labeled label={tx('testComposer.description')}>
              <textarea className="input" data-ui="test-description" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
            </Labeled>
          </details>
        </Card>

        <TestConfigForm value={config} onChange={setConfig} errors={errors} />

        <Card
          title={<>{tr('testComposer.termContentValidation', { term: <Term id="script">{tx('common.script')}</Term>, validation: <Term id="validation">{tx('testComposer.validation')}</Term> })}</>}
          sub={config.script_path ? tx('testComposer.oneTrialRunWith1', { path: config.script_path, rev: file.data ? `r${file.data.revision}` : '…' }) : tx('common.chooseAScript')}
          actions={
            <Button
              size="sm"
              data-ui="test-validate"
              disabled={!file.data || validate.isPending}
              onClick={() =>
                file.data &&
                validate.mutate({ content: file.data.content, hosts: config.target_hosts, path: config.script_path, env: config.env, param: config.param })
              }
            >
              {validate.isPending ? tx('common.validating') : tx('testComposer.validateScript')}
            </Button>
          }
        >
          <details className="advanced">
            <summary>{tx('testComposer.viewContent')}</summary>
            {file.data && <CodeEditor value={file.data.content} onChange={() => {}} readOnly height={320} />}
          </details>
          <div style={{ marginTop: 8 }}>
            <ValidationLog result={validate.data} error={validate.error} />
          </div>
        </Card>
      </div>

      <aside className="composer__side" aria-label={tx('testComposer.summaryAndSave')}>
        <Card data-ui="test-summary" title={tx('common.summary')}>
          <dl className="composer__summary">
            <div>
              <dt>{tx('testComposer.load')}</dt>
              <dd>
                {rate ? (
                  <>
                    <strong>{tx('common.iterationsS', { rate: fmtInt(config.rate ?? 0) })}</strong>
                    <span>{tx('testComposer.agentsUpToVusers', { n: config.agents, vusers: fmtInt(totalVusers) })}</span>
                  </>
                ) : (
                  <>
                    <strong>{tx('common.nVusers', { n: fmtInt(totalVusers) })}</strong>
                    <span>{tx('common.nAgentsVusers', { n: config.agents, vusers: fmtInt(config.vusers_per_agent) })}</span>
                  </>
                )}
              </dd>
            </div>
            <div>
              <dt>{tx('testComposer.time')}</dt>
              <dd>
                <strong>{config.threshold === 'duration' ? (secs ? fmtClock(secs) : '-') : tx('common.iterationsPerVuser', { n: config.iterations ?? '-' })}</strong>
                <span>{config.ramp_up.enabled ? tx('testComposer.withRampUp') : tx('testComposer.allAtOnceNoRamp')}</span>
              </dd>
            </div>
            <div>
              <dt>{tx('common.goals2')}</dt>
              <dd>
                {sloText.length ? sloText.join(' · ') : <span>{tx('testComposer.notSetNoVerdict')}</span>}
                {slo?.abort_on_breach && <span>{tx('testComposer.stopsAutomaticallyIfMissedOver', { secs: slo.abort_window_secs ?? 10 })}</span>}
              </dd>
            </div>
          </dl>
          <p className="card__sub" style={{ margin: '10px 0 2px' }}>
            {rate ? tx('testComposer.expectedIterationsPerSecond') : tx('testComposer.expectedVusers')}{!rate && config.safe_distribution ? tx('testComposer.includingStaggeredAgentStart') : ''}
          </p>
          <RampUpPreview config={config} />
        </Card>

        {free !== null && config.agents > free && (
          <Alert tone="critical">{tx('testComposer.onlyAgentsAvailableRightNow', { n: free })}</Alert>
        )}
        {warnings.map((w, i) => (
          <Alert key={i} tone={w.tone}>
            {w.text}
          </Alert>
        ))}
        {mutationError && <Alert tone="critical">{mutationError.message}</Alert>}
        {touched && errorKeys.length > 0 && (
          <Alert tone="critical">{tr('testComposer.toFix', { n: errorKeys.length, list: errorKeys.map((k, i) => (
              <span key={k}>
                {i > 0 && ', '}
                <button type="button" className="link-btn" onClick={focusFirstError}>
                  {FIELD_NAME[k] ?? k}
                </button>
              </span>
            )) })}</Alert>
        )}

        <Button variant="primary" className="composer__cta" data-ui="test-save" data-ui-press onClick={() => save(false)} disabled={pending}>
          {pending ? tx('common.saving') : edit ? tx('testComposer.saveChanges') : tx('common.save')}
        </Button>
        <Button className="composer__cta composer__cta--run" data-ui="test-save-run" onClick={() => save(true)} disabled={pending}>{tx('testComposer.saveAndRunNow', { load: rate ? tx('common.iterationsS', { rate: fmtInt(config.rate ?? 0) }) : tx('common.nVusers', { n: fmtInt(totalVusers) }) })}</Button>
        <p className="composer__hint">{tx('testComposer.afterSavingYouCanReview')}</p>
        <p className="composer__legal">{tx('common.onlyLoadTestServersYou')}</p>
      </aside>
    </div>
  )
}
