import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { assistantApi, type AssistantMessage, type ChatEvent, type ChatRequest, type ConfirmItem, type PageContext, type ScreenCall, type ScreenResult } from '@/shared/api'
import { languageCode, tx } from '@/shared/i18n'
import { appendLive, type ChatItem } from './history'
import { MAX_SCREEN_ROUNDS, runScreenCalls } from './screen-tools'

const STORAGE = 'sgrinder.assistant.v1'
const MUTATING = new Set(['create_test', 'stop_test', 'save_script'])

interface Saved {
  messages: AssistantMessage[]
  confirm: ConfirmItem[]
  /** Results already run on the screen but not sent yet (while waiting for approval, or after an interruption) */
  screen?: ScreenResult[]
}

/** While answering, the panel must not close even if the AI moves to another screen (assistant-panel) */
let running = 0
export const isAssistantRunning = () => running > 0

function load(): Saved {
  try {
    const s = JSON.parse(sessionStorage.getItem(STORAGE) ?? '') as Saved
    if (Array.isArray(s.messages)) return { messages: s.messages, confirm: s.confirm ?? [], screen: s.screen }
  } catch {
    /* missing or damaged */
  }
  return { messages: [], confirm: [] }
}

/** State of the AI assistant's conversation. It is kept in this tab's sessionStorage, so it continues across screens. */
export function useAssistantChat() {
  const qc = useQueryClient()
  const [saved, setSaved] = useState<Saved>(load)
  const [live, setLive] = useState<ChatItem[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    sessionStorage.setItem(STORAGE, JSON.stringify(saved))
  }, [saved])

  const run = useCallback(
    async (req: Omit<ChatRequest, 'messages'>, optimistic?: ChatItem) => {
      if (busy) return
      setBusy(true)
      setError(null)
      setLive(optimistic ? [optimistic] : [])
      setSaved((s) => ({ ...s, confirm: [] }))
      const ctl = new AbortController()
      abort.current = ctl
      running++
      let changed = false
      let calls: ScreenCall[] = []
      let confirming = false
      let messages = saved.messages
      let results = saved.screen ?? []
      const onEvent = (e: ChatEvent) => {
        switch (e.type) {
          case 'text':
            setLive((l) => appendLive(l, 'assistant', e.text))
            break
          case 'thinking':
            setLive((l) => appendLive(l, 'thinking', e.text))
            break
          case 'tool_start':
            setLive((l) => [...l, { kind: 'tool', id: e.id, name: e.name, input: e.input, status: 'running' }])
            break
          case 'tool_end':
            if (e.ok && MUTATING.has(e.name)) changed = true
            setLive((l) => {
              const i = l.findIndex((x) => x.kind === 'tool' && x.id === e.id)
              const item: ChatItem = {
                kind: 'tool',
                id: e.id,
                name: e.name,
                input: i >= 0 && l[i].kind === 'tool' ? l[i].input : undefined,
                status: e.ok ? 'ok' : /declined this action|without approving/.test(e.summary) ? 'rejected' : 'error',
                summary: e.ok ? undefined : e.summary,
              }
              return i >= 0 ? l.map((x, j) => (j === i ? item : x)) : [...l, item]
            })
            break
          case 'confirm':
            confirming = true
            setSaved((s) => ({ ...s, confirm: e.items }))
            break
          case 'screen':
            calls = e.calls
            break
          case 'notice':
            setLive((l) => [...l, { kind: 'notice', text: e.message }])
            break
          case 'error':
            setError(e.message)
            break
          case 'done':
            messages = e.messages
            setSaved((s) => ({ messages: e.messages, confirm: e.pending ? s.confirm : [] }))
            setLive((l) => l.filter((x) => x.kind === 'notice'))
            break
        }
      }
      try {
        let body: ChatRequest = { ...req, messages, screen_results: results }
        for (let round = 1; ; round++) {
          calls = []
          await assistantApi.chat(body, onEvent, ctl.signal)
          if (!calls.length) break
          results = await runScreenCalls(
            calls,
            (c, r) => {
              setLive((l) => {
                const item: ChatItem = { kind: 'tool', id: c.id, name: c.name, input: c.input, status: r ? (r.ok ? 'ok' : 'error') : 'running', result: r ? JSON.stringify(r.content) : undefined }
                return [...l.filter((x) => x.kind !== 'tool' || x.id !== c.id), item]
              })
              if (r) setSaved((s) => ({ ...s, screen: [...(s.screen ?? []), r] }))
            },
            ctl.signal,
          )
          ctl.signal.throwIfAborted()
          // If an action called together with it waits for approval, send the result along with the decision
          if (confirming) {
            setLive((l) => l.filter((x) => x.kind === 'notice'))
            break
          }
          if (round >= MAX_SCREEN_ROUNDS) {
            setLive([{ kind: 'notice', text: tx('screen.tooManySteps') }])
            break
          }
          body = { messages, screen_results: results }
        }
      } catch (e) {
        if (ctl.signal.aborted) setLive([{ kind: 'notice', text: tx('assistantChat.responseStoppedActionsThatAlready') }])
        else {
          setError(e instanceof Error ? e.message : String(e))
          setLive((l) => l.filter((x) => x.kind !== 'user'))
        }
      } finally {
        running--
        setBusy(false)
        abort.current = null
        if (changed) void qc.invalidateQueries()
      }
    },
    [busy, saved.messages, saved.screen, qc],
  )

  const send = useCallback(
    (text: string, context: PageContext) => run({ input: text, context: { ...context, language: languageCode() } }, { kind: 'user', text, page: context.title }),
    [run],
  )

  const decide = useCallback(
    (decisions: { id: string; approved: boolean }[]) => run({ decisions }),
    [run],
  )

  const stop = useCallback(() => abort.current?.abort(), [])

  const reset = useCallback(() => {
    abort.current?.abort()
    setSaved({ messages: [], confirm: [] })
    setLive([])
    setError(null)
  }, [])

  return { messages: saved.messages, screen: saved.screen, confirm: saved.confirm, live, busy, error, send, decide, stop, reset }
}
