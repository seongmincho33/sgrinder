import { useState } from 'react'
import { API_MODE } from '@/shared/config'
import type { AssistantSettings } from '@/shared/api'
import { Alert, Button, Card, Field, Labeled } from '@/shared/ui'
import { useAssistantSettings, useDeleteAssistantKey, useSaveAssistantSettings } from '../model/queries'

/** Claude API 키와 모델을 정하는 폼. 키는 컨트롤러에 암호화되어 저장되고 다시 보여주지 않습니다. */
export function AssistantSettingsForm() {
  const settings = useAssistantSettings()
  const save = useSaveAssistantSettings()
  const remove = useDeleteAssistantKey()
  const [key, setKey] = useState('')
  const [notice, setNotice] = useState<{ tone?: 'good' | 'critical'; text: string } | null>(null)

  if (API_MODE === 'mock') {
    return (
      <Alert>
        지금은 브라우저 안의 목업 데이터로 실행 중이라 AI 도우미를 쓸 수 없습니다. API 키는 컨트롤러에 저장되므로{' '}
        <code>sgrinder serve</code> 를 띄운 뒤 <code>npm run dev:engine</code> 으로 붙이거나 컨트롤러 주소(기본 7777 포트)로
        접속하세요.
      </Alert>
    )
  }
  if (settings.isPending) return <Card title="Claude API 키">불러오는 중…</Card>
  if (settings.isError) return <Alert tone="critical">설정을 불러오지 못했습니다: {settings.error.message}</Alert>
  const s = settings.data

  const saveKey = () => {
    setNotice(null)
    save.mutate(
      { api_key: key.trim() },
      {
        onSuccess: (r) => {
          setKey('')
          setNotice(r.warning ? { text: r.warning } : { tone: 'good', text: '키를 확인하고 저장했습니다.' })
        },
        onError: (e) => setNotice({ tone: 'critical', text: e.message }),
      },
    )
  }

  return (
    <>
      <Card
        title="Claude API 키"
        sub={
          s.configured ? (
            <>
              저장됨 <code>sk-ant-…{s.key_hint?.replace('…', '')}</code>
            </>
          ) : (
            '아직 없음'
          )
        }
      >
        <form
          className="assistant-settings__key"
          onSubmit={(e) => {
            e.preventDefault()
            if (key.trim()) saveKey()
          }}
        >
          <Field
            label={s.configured ? '새 키로 바꾸기' : 'API 키'}
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="sk-ant-api03-…"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            hint="Claude Console(platform.claude.com)의 Settings → API Keys 에서 만듭니다. 사용 요금은 이 키의 계정에 청구됩니다."
            suffix={
              <Button variant="primary" type="submit" disabled={!key.trim() || save.isPending}>
                {save.isPending ? '확인 중…' : '확인하고 저장'}
              </Button>
            }
          />
        </form>
        {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
        <ul className="assistant-settings__notes">
          <li>키는 컨트롤러에 암호화(ChaCha20-Poly1305)되어 저장되고, 저장한 뒤에는 화면에 다시 보이지 않습니다.</li>
          <li>AI 요청은 브라우저가 아니라 컨트롤러가 Claude API 로 보냅니다. 키가 브라우저로 내려오지 않습니다.</li>
          {!s.persisted && (
            <li>
              컨트롤러가 <code>--data-dir</code> 없이 실행 중이라 키를 메모리에만 둡니다. 컨트롤러를 다시 켜면 다시 넣어야 합니다.
            </li>
          )}
          <li>
            컨트롤러에는 아직 로그인 기능이 없습니다. 컨트롤러 화면에 접속할 수 있는 사람은 누구나 이 키로 AI 도우미를 쓸 수 있으니
            믿을 수 있는 네트워크에서만 여세요.
          </li>
        </ul>
        {s.configured && (
          <div>
            <Button
              variant="danger"
              size="sm"
              disabled={remove.isPending}
              onClick={() => remove.mutate(undefined, { onSuccess: () => setNotice({ text: '키를 지웠습니다.' }) })}
            >
              키 지우기
            </Button>
          </div>
        )}
      </Card>

      <ModelCard settings={s} />
    </>
  )
}

const CUSTOM = '__custom__'

/** 목록에서 고르거나 모델 ID 를 직접 입력. 목록에 없는 ID 는 컨트롤러가 Claude API 에 있는지 확인합니다. */
function ModelCard({ settings: s }: { settings: AssistantSettings }) {
  const save = useSaveAssistantSettings()
  const listed = s.models.some((m) => m.id === s.model)
  const [custom, setCustom] = useState(!listed)
  const [id, setId] = useState(listed ? '' : s.model)
  const typed = id.trim()

  return (
    <Card title="모델" sub={<>지금 쓰는 모델 <code>{s.model}</code></>}>
      <Labeled label="Claude 모델">
        <select
          className="input"
          value={custom ? CUSTOM : s.model}
          disabled={save.isPending}
          onChange={(e) => {
            save.reset()
            if (e.target.value === CUSTOM) {
              setCustom(true)
              return
            }
            setCustom(false)
            save.mutate({ model: e.target.value })
          }}
        >
          {!listed && !custom && <option value={s.model}>{s.model}</option>}
          {s.models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
          <option value={CUSTOM}>직접 입력…</option>
        </select>
      </Labeled>
      {custom && (
        <form
          className="assistant-settings__model"
          onSubmit={(e) => {
            e.preventDefault()
            if (typed && typed !== s.model) save.mutate({ model: typed })
          }}
        >
          <Field
            label="모델 ID"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="claude-opus-5-6"
            value={id}
            onChange={(e) => {
              save.reset()
              setId(e.target.value)
            }}
            hint="Claude API 의 모델 ID 를 그대로 넣으세요. API 키가 있으면 쓸 수 있는 모델인지 확인한 뒤 저장합니다."
            suffix={
              <Button variant="primary" type="submit" disabled={!typed || typed === s.model || save.isPending}>
                {save.isPending ? '확인 중…' : '저장'}
              </Button>
            }
          />
        </form>
      )}
      {save.isError && <Alert tone="critical">{save.error.message}</Alert>}
      {save.isSuccess && (
        <Alert tone={save.data.warning ? 'warning' : 'good'}>
          {save.data.warning ?? `다음 메시지부터 ${save.data.settings.model} 모델을 씁니다.`}
        </Alert>
      )}
    </Card>
  )
}
