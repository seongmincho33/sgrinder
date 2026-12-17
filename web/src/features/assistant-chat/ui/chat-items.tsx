import { Markdown } from '@/shared/ui'
import { TOOL_LABELS, type ChatItem } from '../model/history'

const STATUS: Record<string, string> = {
  running: '실행 중…',
  ok: '완료',
  error: '실패',
  rejected: '거부됨',
  waiting: '승인 대기',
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
                {it.page && <div className="chat-msg__page">{it.page} 화면에서</div>}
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
                <summary>생각 과정</summary>
                <div>{it.text}</div>
              </details>
            )
          case 'tool': {
            const detail = inputSummary(it.name, it.input)
            return (
              <div key={i} className={`chat-tool chat-tool--${it.status}`}>
                <span className="chat-tool__dot" aria-hidden />
                <span className="chat-tool__name">{TOOL_LABELS[it.name] ?? it.name}</span>
                {detail && <code className="chat-tool__arg">{detail}</code>}
                <span className="chat-tool__status">{STATUS[it.status]}</span>
                {it.summary && <div className="chat-tool__summary">{it.summary}</div>}
              </div>
            )
          }
          case 'notice':
            return (
              <div key={i} className="chat-notice">
                {it.text}
              </div>
            )
        }
      })}
    </>
  )
}
