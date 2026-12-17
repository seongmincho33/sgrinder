import { useState } from 'react'
import { API_MODE } from '@/shared/config'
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

      <Card title="모델" sub="대화마다 이 모델을 씁니다">
        <Labeled label="Claude 모델">
          <select
            className="input"
            value={s.model}
            disabled={save.isPending}
            onChange={(e) =>
              save.mutate({ model: e.target.value }, { onError: (err) => setNotice({ tone: 'critical', text: err.message }) })
            }
          >
            {s.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </Labeled>
      </Card>
    </>
  )
}
