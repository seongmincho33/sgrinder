import { useState } from 'react'
import { useNavigate } from 'react-router'
import { CheckResult, useCheckScript } from '@/features/check-script'
import { emptyOverrides, OverrideFields, toOverrides, useStartTest, type OverrideInputs } from '@/features/start-test'
import { BASIC_SCRIPT, MAX_RPS_SCRIPT } from '@/shared/api'
import { Alert, Button, Card, CodeEditor, Field } from '@/shared/ui'

const EXAMPLES = { 기본: BASIC_SCRIPT, '최대 처리량': MAX_RPS_SCRIPT }

/** 스크립트 작성 → 검증 → 옵션 덮어쓰기 → 시작. */
export function TestComposer({ initial }: { initial?: { name: string; script: string } }) {
  const nav = useNavigate()
  const [name, setName] = useState(initial?.name ?? '')
  const [script, setScript] = useState(initial?.script ?? BASIC_SCRIPT)
  const [ov, setOv] = useState<OverrideInputs>(emptyOverrides)
  const check = useCheckScript()
  const start = useStartTest()
  const [formError, setFormError] = useState<string | null>(null)

  const checked = check.data?.ok ? check.data.options : undefined

  const onStart = () => {
    setFormError(null)
    const o = toOverrides(ov)
    if (!o.ok) return setFormError(o.error)
    start.mutate(
      { name: name.trim() || '이름 없는 테스트', script, overrides: o.value },
      { onSuccess: (t) => nav(`/tests/${t.id}`) },
    )
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Card>
        <div style={{ display: 'grid', gap: 16 }}>
          <Field label="테스트 이름" value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 주문 API 피크 부하" />
          <OverrideFields
            value={ov}
            onChange={setOv}
            placeholders={
              checked && {
                vusers: String(checked.vusers),
                duration: checked.duration,
                ramp_up: checked.ramp_up,
                iterations: checked.iterations === null ? '제한 없음' : String(checked.iterations),
              }
            }
          />
        </div>
      </Card>

      <Card
        title="스크립트 (Lua 5.4)"
        sub="Ctrl/⌘ + Enter 로 검증"
        actions={
          <span style={{ display: 'inline-flex', gap: 6 }}>
            {Object.entries(EXAMPLES).map(([k, v]) => (
              <Button key={k} size="sm" variant="ghost" onClick={() => (setScript(v), check.reset())}>
                예제: {k}
              </Button>
            ))}
          </span>
        }
      >
        <CodeEditor value={script} onChange={(v) => (setScript(v), check.data && check.reset())} onSubmit={() => check.mutate(script)} height={460} />
      </Card>

      <CheckResult result={check.data} error={check.error} />
      {(formError || start.error) && <Alert tone="critical">{formError ?? start.error?.message}</Alert>}

      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <Button onClick={() => check.mutate(script)} disabled={check.isPending}>
          {check.isPending ? '검증 중…' : '스크립트 검증'}
        </Button>
        <Button variant="primary" onClick={onStart} disabled={start.isPending}>
          {start.isPending ? '시작하는 중…' : '테스트 시작'}
        </Button>
      </div>
    </div>
  )
}
