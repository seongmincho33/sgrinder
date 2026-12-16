import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { ChatItems, ConfirmCard, toChatItems, useAssistantChat } from '@/features/assistant-chat'
import { useAssistantSettings } from '@/features/assistant-settings'
import { API_MODE } from '@/shared/config'
import { Alert, Button } from '@/shared/ui'
import { pageInfo } from '../model/page-context'
import './assistant-panel.css'

const OPEN_KEY = 'sgrinder.assistant.open'

/** 모든 화면 오른쪽 아래에 붙는 AI 도우미. 지금 보고 있는 화면과 테스트를 함께 알려 줍니다. */
export function AssistantPanel() {
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) === '1')
  useEffect(() => {
    localStorage.setItem(OPEN_KEY, open ? '1' : '0')
    // 넓은 화면에서는 본문을 밀어서 패널이 내용을 가리지 않게 함
    document.body.classList.toggle('assistant-open', open)
  }, [open])

  return (
    <>
      {!open && (
        <button type="button" className="assistant-fab" onClick={() => setOpen(true)} aria-label="AI 도우미 열기">
          <Sparkle />
          AI 도우미
        </button>
      )}
      {open && <Panel onClose={() => setOpen(false)} />}
    </>
  )
}

function Panel({ onClose }: { onClose(): void }) {
  const loc = useLocation()
  const info = useMemo(() => pageInfo(loc.pathname, loc.search), [loc.pathname, loc.search])
  const settings = useAssistantSettings()
  const chat = useAssistantChat()
  const [input, setInput] = useState('')
  const [decisions, setDecisions] = useState<Record<string, boolean>>({})
  const scroller = useRef<HTMLDivElement>(null)

  const items = useMemo(() => toChatItems(chat.messages, chat.confirm.length > 0), [chat.messages, chat.confirm.length])
  const ready = API_MODE === 'http' && settings.data?.configured === true

  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [items, chat.live, chat.confirm, chat.error])

  // 도구 호출 ID 는 매번 새로 생기므로 이전 카드의 결정과 섞이지 않습니다.
  const decide = (id: string, approved: boolean) => {
    const next = { ...decisions, [id]: approved }
    setDecisions(next)
    if (chat.confirm.every((c) => c.id in next)) {
      void chat.decide(chat.confirm.map((c) => ({ id: c.id, approved: next[c.id] })))
    }
  }

  const submit = (text: string) => {
    const t = text.trim()
    if (!t || chat.busy || !ready) return
    setInput('')
    void chat.send(t, info.context)
  }

  const model = settings.data?.models.find((m) => m.id === settings.data?.model)

  return (
    <aside className="assistant-panel" aria-label="AI 도우미">
      <header className="assistant-panel__head">
        <Sparkle />
        <div className="assistant-panel__title">
          <strong>AI 도우미</strong>
          <span>{model ? model.label.replace(/ \(.*\)$/, '') : 'Claude'} · {info.context.title} 화면</span>
        </div>
        <Button size="sm" variant="ghost" onClick={chat.reset} disabled={chat.messages.length === 0 && chat.live.length === 0}>
          새 대화
        </Button>
        <Button size="sm" variant="ghost" onClick={onClose} aria-label="닫기">
          ✕
        </Button>
      </header>

      <div className="assistant-panel__body" ref={scroller}>
        {API_MODE === 'mock' ? (
          <Alert>
            목업 모드에서는 AI 도우미를 쓸 수 없습니다. 컨트롤러(<code>sgrinder serve</code>)에 붙여서 열어 주세요.
          </Alert>
        ) : settings.isPending ? null : !ready ? (
          <div className="assistant-panel__setup">
            <p>Claude API 키를 넣으면 AI 도우미가 테스트를 같이 만들고, 결과를 해석하고, 처음 해보는 분을 안내합니다.</p>
            <Link to="/settings" className="btn btn--primary">
              설정에서 API 키 넣기
            </Link>
          </div>
        ) : (
          <>
            {items.length === 0 && chat.live.length === 0 && (
              <div className="assistant-panel__intro">
                <p>
                  부하 테스트를 만들고 시작하거나, 결과를 해석하거나, 용어를 물어보세요. 실제 트래픽을 보내는 작업은 실행 전에 꼭
                  승인을 받습니다.
                </p>
                <p className="assistant-panel__legal">본인이 소유했거나 테스트 허가를 받은 서버에만 부하를 주세요.</p>
              </div>
            )}
            <ChatItems items={items} />
            <ChatItems items={chat.live} />
            {chat.busy && !chat.live.some((l) => l.kind === 'assistant') && <div className="assistant-panel__typing">생각하는 중…</div>}
            {chat.error && <Alert tone="critical">{chat.error}</Alert>}
            {!chat.busy &&
              chat.confirm.map((c) => (
                <ConfirmCard key={c.id} item={c} disabled={chat.busy || c.id in decisions} onDecide={(ok) => decide(c.id, ok)} />
              ))}
          </>
        )}
      </div>

      {ready && (
        <footer className="assistant-panel__foot">
          {items.length === 0 && !chat.busy && (
            <div className="assistant-panel__suggest">
              {info.suggestions.map((s) => (
                <button key={s} type="button" className="chip" onClick={() => submit(s)}>
                  {s}
                </button>
              ))}
            </div>
          )}
          <form
            className="assistant-panel__form"
            onSubmit={(e) => {
              e.preventDefault()
              submit(input)
            }}
          >
            <textarea
              className="input"
              rows={2}
              value={input}
              placeholder={chat.confirm.length ? '승인하지 않고 다른 말을 보내면 그 작업은 실행되지 않습니다' : '무엇이든 물어보세요 (Enter 로 보내기, Shift+Enter 줄바꿈)'}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  submit(input)
                }
              }}
            />
            {chat.busy ? (
              <Button onClick={chat.stop}>중단</Button>
            ) : (
              <Button variant="primary" type="submit" disabled={!input.trim()}>
                보내기
              </Button>
            )}
          </form>
        </footer>
      )}
    </aside>
  )
}

function Sparkle() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
      <path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5l-2.2-6.3L3.5 10l6.3-1.7z" fill="currentColor" />
      <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" fill="currentColor" opacity=".7" />
    </svg>
  )
}
