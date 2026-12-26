import { serverText, tx } from '@/shared/i18n'
import { Markdown } from '@/shared/ui'
import { TOOL_LABELS, type ChatItem } from '../model/history'
import { parseSetResult, SCREEN_TOOLS } from '../model/screen-tools'
import { ChangeCard } from './change-card'

const STATUS: Record<string, string> = {
  running: tx('assistantChat.running'),
  ok: tx('assistantChat.done'),
  error: tx('common.failed'),
  rejected: tx('assistantChat.declined'),
  waiting: tx('assistantChat.waitingForApproval'),
}

function inputSummary(name: string, input: unknown): string | null {
  if (!input || typeof input !== 'object') return null
  const o = input as Record<string, unknown>
  if (name === 'create_test') return `${String(o.name ?? '')} · ${String(o.script_path ?? '')}`
  for (const k of ['test_id', 'path', 'query']) if (typeof o[k] === 'string') return o[k] as string
  return null
}

export function ChatItems({ items }: { items: ChatItem[] }) {
  return (
    <>
      {items.map((it, i) => {
        switch (it.kind) {
          case 'user':
            return (
              <div key={i} className="chat-msg chat-msg--user">
                {it.page && <div className="chat-msg__page">{tx('assistantChat.fromThePage', { page: it.page })}</div>}
                <div className="chat-msg__bubble">{it.text}</div>
              </div>
            )
          case 'assistant':
            return (
              <div key={i} className="chat-msg chat-msg--assistant">
                <Markdown text={it.text} />
              </div>
            )
          case 'thinking':
            return (
              <details key={i} className="chat-thinking">
                <summary>{tx('assistantChat.thinking')}</summary>
                <div>{it.text}</div>
              </details>
            )
          case 'tool': {
            const detail = inputSummary(it.name, it.input)
            const set = it.name === 'set_fields' ? parseSetResult(it.result) : null
            return (
              <div key={i} className={`chat-tool chat-tool--${it.status}`}>
                <span className="chat-tool__dot" aria-hidden />
                <span className="chat-tool__name">{TOOL_LABELS[it.name] ?? it.name}</span>
                {detail && <code className="chat-tool__arg">{detail}</code>}
                <span className="chat-tool__status">{STATUS[it.status]}</span>
                {set && set.changed.length > 0 && <ChangeCard result={set} />}
                {/* Reasons why a screen tool failed are meant for the AI, so they are not shown */}
                {it.summary && !SCREEN_TOOLS.has(it.name) && <div className="chat-tool__summary">{serverText(it.summary)}</div>}
              </div>
            )
          }
          case 'notice':
            return (
              <div key={i} className="chat-notice">
                {serverText(it.text)}
              </div>
            )
        }
      })}
    </>
  )
}
