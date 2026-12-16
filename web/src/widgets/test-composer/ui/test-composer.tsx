import { useState } from 'react'
import { useNavigate } from 'react-router'
import { defaultTestConfig, type TestConfig, type TestRun } from '@/shared/api'
import { useAgents } from '@/entities/agent'
import { useScriptFile, useScripts } from '@/entities/script'
import { TestConfigForm, validateConfig } from '@/features/configure-test'
import { useStartTest } from '@/features/start-test'
import { useValidateScript, ValidationLog } from '@/features/validate-script'
import { Alert, Button, Card, CodeEditor, Field, Labeled, Term } from '@/shared/ui'

const pad = (n: number) => String(n).padStart(2, '0')
const toLocalInput = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 이름·태그·설명 → 설정 → 스크립트 확인·검증 → 바로 시작 또는 예약. */
export function TestComposer({ from, script }: { from?: TestRun; script?: string }) {
  const nav = useNavigate()
  const scripts = useScripts()
  const agents = useAgents(5000)
  const [name, setName] = useState(from ? `${from.name} (복제)` : '')
  const [tags, setTags] = useState(from?.tags.join(', ') ?? '')
  const [description, setDescription] = useState(from?.description ?? '')
  const [draft, setConfig] = useState<TestConfig>(() => from?.config ?? defaultTestConfig(script ?? ''))
  const [when, setWhen] = useState<'now' | 'later'>('now')
  const [at, setAt] = useState(() => toLocalInput(Date.now() + 3_600_000))
  const [touched, setTouched] = useState(false)
  const start = useStartTest()
  const validate = useValidateScript()
  // 스크립트를 아직 안 골랐으면 첫 번째 스크립트를 씀
  const firstScript = scripts.data?.find((s) => s.kind === 'file' && s.path.endsWith('.lua'))?.path ?? ''
  const config = draft.script_path ? draft : { ...draft, script_path: firstScript }
  const file = useScriptFile(config.script_path || null, config.script_revision ?? undefined)

  const free = agents.data
    ? agents.data.filter((a) => a.approved && a.state === 'ready' && (!config.region || a.region === config.region)).length
    : null
  const errors = touched ? validateConfig(config, null) : {}
  const scheduledAt = when === 'later' ? new Date(at).getTime() : null
  const [scheduleError, setScheduleError] = useState<string | null>(null)

  const onStart = () => {
    setTouched(true)
    const badTime = when === 'later' && !(scheduledAt && scheduledAt > Date.now())
    setScheduleError(badTime ? '지금보다 뒤 시각을 고르세요' : null)
    if (Object.keys(validateConfig(config, null)).length || badTime) return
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

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Card>
        <div className="form-grid" style={{ gridTemplateColumns: '2fr 1fr' }}>
          <Field label="테스트 이름" value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 주문 API 피크 부하" />
          <Field label="태그" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="쉼표로 구분: order, peak" />
        </div>
        <div style={{ marginTop: 12 }}>
          <Labeled label="설명">
            <textarea className="input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Labeled>
        </div>
      </Card>

      <TestConfigForm value={config} onChange={setConfig} errors={errors} />

      {free !== null && config.agents > free && (
        <Alert tone="critical">지금 쓸 수 있는 에이전트는 {free}대입니다. 시작하면 에이전트가 모자라 실패합니다. 예약하거나 에이전트 수를 줄이세요.</Alert>
      )}

      <Card
        title={<><Term id="script">스크립트</Term> 확인 · <Term id="validation">검증</Term></>}
        sub={config.script_path ? `${config.script_path} @ ${file.data ? `r${file.data.revision}` : '…'}` : '스크립트를 고르세요'}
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

      <Card title={<>실행 시각 (<Term id="schedule">예약</Term>)</>}>
        <div className="toolbar">
          <label className="checkbox">
            <input type="radio" name="when" checked={when === 'now'} onChange={() => setWhen('now')} />
            바로 시작
          </label>
          <label className="checkbox">
            <input type="radio" name="when" checked={when === 'later'} onChange={() => setWhen('later')} />
            예약
          </label>
          <input
            className="input"
            type="datetime-local"
            disabled={when !== 'later'}
            value={at}
            aria-label="예약 시각"
            onChange={(e) => setAt(e.target.value)}
          />
          {touched && scheduleError && <span className="field__error">{scheduleError}</span>}
        </div>
      </Card>

      {start.error && <Alert tone="critical">{start.error.message}</Alert>}
      {touched && Object.keys(errors).length > 0 && <Alert tone="critical">빨간 칸을 고쳐 주세요.</Alert>}

      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <Button variant="primary" onClick={onStart} disabled={start.isPending}>
          {start.isPending ? '저장하는 중…' : when === 'later' ? '저장하고 예약' : '저장하고 시작'}
        </Button>
      </div>
    </div>
  )
}
