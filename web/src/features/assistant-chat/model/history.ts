import type { AssistantBlock, AssistantMessage } from '@/shared/api'

export type ToolStatus = 'running' | 'ok' | 'error' | 'rejected' | 'waiting'

export type ChatItem =
  | { kind: 'user'; text: string; page?: string }
  | { kind: 'assistant'; text: string }
  | { kind: 'thinking'; text: string }
  | { kind: 'tool'; id: string; name: string; input: unknown; status: ToolStatus; summary?: string }
  | { kind: 'notice'; text: string; tone?: 'critical' }

export const TOOL_LABELS: Record<string, string> = {
  list_agents: '에이전트 목록 조회',
  list_tests: '테스트 목록 조회',
  get_test: '테스트 결과 읽기',
  get_live_stats: '실시간 통계 읽기',
  stop_test: '테스트 중지',
  list_scripts: '스크립트 목록 조회',
  read_script: '스크립트 읽기',
  save_script: '스크립트 저장 (대상 서버 등록)',
  validate_script: '스크립트 검증 실행',
  create_test: '부하 테스트 시작',
  list_nearby_services: '주변 서버 탐색 결과 읽기',
  discover_nearby: '주변 서버 탐색 (승인 필요)',
}

const blocksOf = (m: AssistantMessage): AssistantBlock[] =>
  typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content

const PAGE_RE = /^<page_context>\n화면: (.*?) \(/

/** 대화 기록(Claude 형식)을 화면에 그릴 항목으로 바꿉니다. 도구 호출은 결과와 짝지어 상태를 붙입니다. */
export function toChatItems(messages: AssistantMessage[], pending = false): ChatItem[] {
  const results = new Map<string, { content: string; is_error?: boolean }>()
  for (const m of messages) {
    if (m.role !== 'user') continue
    for (const b of blocksOf(m)) {
      if (b.type === 'tool_result') {
        const r = b as { tool_use_id: string; content: unknown; is_error?: boolean }
        results.set(r.tool_use_id, {
          content: typeof r.content === 'string' ? r.content : JSON.stringify(r.content),
          is_error: r.is_error,
        })
      }
    }
  }
  const items: ChatItem[] = []
  messages.forEach((m, mi) => {
    const isLast = mi === messages.length - 1
    if (m.role === 'user') {
      let page: string | undefined
      const texts: string[] = []
      for (const b of blocksOf(m)) {
        if (b.type !== 'text') continue
        const t = (b as { text: string }).text
        const pm = PAGE_RE.exec(t)
        if (pm) page = pm[1]
        else if (!t.startsWith('<page_context>')) texts.push(t)
      }
      if (texts.length) items.push({ kind: 'user', text: texts.join('\n\n'), page })
      return
    }
    for (const b of blocksOf(m)) {
      if (b.type === 'text') {
        const t = (b as { text: string }).text
        if (t.trim()) items.push({ kind: 'assistant', text: t })
      } else if (b.type === 'thinking') {
        const t = (b as { thinking: string }).thinking
        if (t.trim()) items.push({ kind: 'thinking', text: t })
      } else if (b.type === 'tool_use') {
        const u = b as { id: string; name: string; input: unknown }
        const r = results.get(u.id)
        let status: ToolStatus = 'ok'
        let summary: string | undefined
        if (!r) status = pending && isLast ? 'waiting' : 'error'
        else if (r.is_error) {
          status = /거부|승인하지 않고/.test(r.content) ? 'rejected' : 'error'
          summary = r.content
        }
        items.push({ kind: 'tool', id: u.id, name: u.name, input: u.input, status, summary })
      }
    }
  })
  return items
}

/** 스트리밍 중에 들어오는 이벤트를 화면 항목에 이어 붙입니다. */
export function appendLive(items: ChatItem[], kind: 'assistant' | 'thinking', text: string): ChatItem[] {
  const last = items.at(-1)
  if (last && last.kind === kind) return [...items.slice(0, -1), { ...last, text: last.text + text }]
  return [...items, { kind, text }]
}
