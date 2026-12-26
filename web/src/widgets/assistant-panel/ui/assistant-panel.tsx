import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, matchPath, useLocation } from 'react-router'
import { ChatItems, ConfirmCard, isAssistantRunning, takeAsk, toChatItems, useAssistantChat, usePendingAsk } from '@/features/assistant-chat'
import { useAssistantSettings } from '@/features/assistant-settings'
import { InsightWatcher } from '@/features/run-insights'
import { TutorialCard, useTutorial, type Tutorial } from '@/features/tutorial'
import { serverText, tr, tx } from '@/shared/i18n'
import { API_MODE } from '@/shared/config'
import { usePointers } from '@/shared/screen'
import { Alert, Button } from '@/shared/ui'
import { pageInfo } from '../model/page-context'
import { NoticeStack } from './notice-stack'
import './assistant-panel.css'

/** 본문을 옆으로 밀어도 본문이 1100px 이상 남는 너비. 이보다 좁으면 본문 위에 겹쳐 띄움 */
const DOCK_MIN = 1600

/** 모든 화면 오른쪽 아래에 붙는 AI 도우미. 지금 보고 있는 화면과 테스트를 함께 알려 줍니다. */
export function AssistantPanel() {
  const loc = useLocation()
  const tutorial = useTutorial()
  const settings = useAssistantSettings()
  const canChat = API_MODE === 'http' && settings.data?.configured === true
  // 연 화면의 경로. 겹쳐 띄운(좁은 화면) 상태에서 다른 화면으로 가면 닫힌 것으로 봐서 새 화면을 가리지 않음
  const [openedAt, setOpenedAt] = useState<string | null>(null)
  // AI 가 답하는 중에 화면을 옮기면 따라감. 닫히면 대화가 끊김
  if (openedAt !== null && openedAt !== loc.pathname && isAssistantRunning()) setOpenedAt(loc.pathname)
  // 다른 곳의 "AI에게 묻기" 버튼. 그 테스트 화면으로 옮긴 뒤에 엶
  const viewing = matchPath('/tests/:id', loc.pathname)?.params.id
  const ask = usePendingAsk()
  if (ask && ask.testId === viewing && openedAt !== loc.pathname) setOpenedAt(loc.pathname)
  const open = openedAt !== null && (openedAt === loc.pathname || innerWidth >= DOCK_MIN)
  const setOpen = (v: boolean) => setOpenedAt(v ? loc.pathname : null)
  useEffect(() => {
    // 넓은 화면에서만 본문을 밀어서 나란히 보여줌 (CSS 가 너비를 판단)
    document.body.classList.toggle('assistant-open', open)
  }, [open])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.term-tip')) setOpenedAt(null)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [open])

  return (
    <>
      <InsightWatcher viewing={viewing} />
      {/* 튜토리얼 카드와 같은 자리라, 안내 중에는 카드만 */}
      {!open && !tutorial.active && <NoticeStack viewing={viewing} />}
      {!open && tutorial.active && <TutorialCard tutorial={tutorial} onAsk={canChat ? () => setOpen(true) : undefined} />}
      {!open && !tutorial.active && (
        <button type="button" className="assistant-fab" onClick={() => setOpen(true)} aria-label={tx('assistantPanel.openAiAssistant')}>
          <Sparkle />
          <span className="assistant-fab__label">{tx('common.aiAssistant')}</span>
        </button>
      )}
      {open && <Panel viewing={viewing} tutorial={tutorial} onClose={() => setOpen(false)} />}
    </>
  )
}

function Panel({ viewing, tutorial, onClose }: { viewing?: string; tutorial: Tutorial; onClose(): void }) {
  const loc = useLocation()
  const info = useMemo(() => pageInfo(loc.pathname, loc.search), [loc.pathname, loc.search])
  const settings = useAssistantSettings()
  const chat = useAssistantChat()
  const [input, setInput] = useState('')
  const [decisions, setDecisions] = useState<Record<string, boolean>>({})
  const scroller = useRef<HTMLDivElement>(null)

  const waiting = chat.confirm.length > 0 || (chat.busy && 'running')
  // 실행 중인 화면 도구는 live 에 있으므로 기록 쪽은 빼고 그림
  const items = useMemo(() => {
    const shown = new Set(chat.live.map((l) => l.kind === 'tool' && l.id))
    return toChatItems(chat.messages, waiting, chat.screen).filter((i) => i.kind !== 'tool' || !shown.has(i.id))
  }, [chat.messages, chat.live, chat.screen, waiting])
  // 짚은 곳을 가리지 않도록 아래쪽으로 줄임. 넓은 화면에서는 본문과 나란하므로 그대로
  const pointers = usePointers()
  const [expanded, setExpanded] = useState<unknown>(null)
  const compact = pointers.length > 0 && expanded !== pointers
  const ready = API_MODE === 'http' && settings.data?.configured === true

  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [items, chat.live, chat.confirm, chat.error, compact])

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
    void chat.send(t, tutorial.active ? { ...info.context, tutorial: `${tutorial.index + 1}/${tutorial.total} ${tutorial.step}` } : info.context)
  }

  // 버튼으로 넘어온 질문: 보낼 수 있으면 바로 보내고, 아니면 입력칸에 적어 둠
  const ask = usePendingAsk()
  const settled = API_MODE === 'mock' || !settings.isPending
  useEffect(() => {
    if (!ask || ask.testId !== viewing || !settled || !takeAsk()) return
    if (ready && !chat.busy && !chat.confirm.length) void chat.send(ask.text, info.context)
    // 버튼에서 넘어온 질문은 한 번만 옮겨 적음
    // oxlint-disable-next-line react/set-state-in-effect
    else setInput(ask.text)
  }, [ask, viewing, settled, ready, chat, info])

  const model = settings.data?.models.find((m) => m.id === settings.data?.model)

  return (
    <aside className={`assistant-panel${compact ? ' assistant-panel--compact' : ''}`} aria-label={tx('common.aiAssistant')}>
      <header className="assistant-panel__head">
        <Sparkle />
        <div className="assistant-panel__title">
          <strong>{tx('common.aiAssistant')}</strong>
          <span>{tx('assistantPanel.modelTitlePage', { model: model ? model.label.replace(/ \(.*\)$/, '') : (settings.data?.model ?? 'Claude'), title: info.context.title ?? '' })}</span>
        </div>
        <Button size="sm" variant="ghost" onClick={chat.reset} disabled={chat.messages.length === 0 && chat.live.length === 0}>{tx('assistantPanel.newChat')}</Button>
        {compact && (
          <Button size="sm" variant="ghost" className="assistant-panel__expand" onClick={() => setExpanded(pointers)}>{tx('screen.expand')}</Button>
        )}
        <Button size="sm" variant="ghost" onClick={onClose} aria-label={tx('common.close')}>
          ✕
        </Button>
      </header>

      <NoticeStack viewing={viewing} />
      <TutorialBar tutorial={tutorial} onOpen={onClose} prominent={!ready || items.length === 0} />

      <div className="assistant-panel__body" ref={scroller}>
        {API_MODE === 'mock' ? (
          <div className="assistant-panel__intro">
            <Alert>{tr('assistantPanel.youreRunningOnMockData', { code: <code>sgrinder serve</code> })}</Alert>
            <p>{tx('assistantPanel.onceConnectedYouCanAsk')}</p>
            <ul className="assistant-panel__examples">
              {info.suggestions.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          </div>
        ) : settings.isPending ? null : !ready ? (
          <div className="assistant-panel__setup">
            <p>{tx('assistantPanel.addAClaudeApiKey')}</p>
            <Link to="/settings" className="btn btn--primary">{tx('assistantPanel.addAnApiKeyIn')}</Link>
          </div>
        ) : (
          <>
            {items.length === 0 && chat.live.length === 0 && (
              <div className="assistant-panel__intro">
                <p>{tx('assistantPanel.createAndStartALoad')}</p>
                <p className="assistant-panel__legal">{tx('assistantPanel.onlyLoadTestServersYou')}</p>
              </div>
            )}
            <ChatItems items={items} />
            <ChatItems items={chat.live} />
            {chat.busy && !chat.live.some((l) => l.kind === 'assistant') && <div className="assistant-panel__typing">{tx('assistantPanel.thinking')}</div>}
            {chat.error && <Alert tone="critical">{serverText(chat.error)}</Alert>}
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
              placeholder={chat.confirm.length ? tx('assistantPanel.ifYouSendAnotherMessage') : tx('assistantPanel.askAnythingEnterToSend')}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  submit(input)
                }
              }}
            />
            {chat.busy ? (
              <Button onClick={chat.stop}>{tx('assistantPanel.stop')}</Button>
            ) : (
              <Button variant="primary" type="submit" disabled={!input.trim()}>{tx('assistantPanel.send')}</Button>
            )}
          </form>
        </footer>
      )}
    </aside>
  )
}

/** 튜토리얼 시작·이어 하기. 대화를 시작한 뒤에는 하던 튜토리얼이 있을 때만 보임 */
function TutorialBar({ tutorial: t, onOpen, prominent }: { tutorial: Tutorial; onOpen(): void; prominent: boolean }) {
  const going = t.active || t.paused
  if (!going && !prominent) return null
  const open = (f: () => void) => () => (onOpen(), f())
  return (
    <div className="assistant-panel__tutorial">
      <span>{going ? tx('tutorial.inProgress', { n: t.index + 1, total: t.total }) : tx('tutorial.startHint')}</span>
      {t.paused && <Button size="sm" variant="ghost" onClick={open(t.restart)}>{tx('tutorial.restart')}</Button>}
      <Button size="sm" variant="primary" onClick={t.active ? onOpen : open(t.paused ? t.resume : t.restart)}>
        {going ? tx('tutorial.resume') : tx('tutorial.start')}
      </Button>
    </div>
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
