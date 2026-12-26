import type { AssistantBlock, AssistantMessage, ScreenResult } from '@/shared/api'
import { tx } from '@/shared/i18n'

export type ToolStatus = 'running' | 'ok' | 'error' | 'rejected' | 'waiting'

export type ChatItem =
  | { kind: 'user'; text: string; page?: string }
  | { kind: 'assistant'; text: string }
  | { kind: 'thinking'; text: string }
  | { kind: 'tool'; id: string; name: string; input: unknown; status: ToolStatus; summary?: string; result?: string }
  | { kind: 'notice'; text: string; tone?: 'critical' }

export const TOOL_LABELS: Record<string, string> = {
  list_agents: tx('assistantChat.listAgents'),
  list_tests: tx('assistantChat.listTests'),
  get_test: tx('assistantChat.readTestResult'),
  get_live_stats: tx('assistantChat.readLiveStats'),
  stop_test: tx('common.stopTest'),
  list_scripts: tx('assistantChat.listScripts'),
  read_script: tx('assistantChat.readScript'),
  save_script: tx('assistantChat.saveScriptRegistersTheTarget'),
  validate_script: tx('assistantChat.validateScript'),
  create_test: tx('assistantChat.startLoadTest'),
  list_nearby_services: tx('assistantChat.readNearbyServerScan'),
  discover_nearby: tx('assistantChat.scanForNearbyServersNeeds'),
  read_screen: tx('screen.readScreen'),
  open_page: tx('screen.openPage'),
  set_fields: tx('screen.setFields'),
  press: tx('screen.press'),
  point_at: tx('screen.pointAt'),
  undo_changes: tx('screen.undoChanges'),
}

const blocksOf = (m: AssistantMessage): AssistantBlock[] =>
  typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content

/** "화면:" 은 예전 버전에서 저장한 대화 */
const PAGE_RE = /^<page_context>\n(?:Page|화면): (.*?) \(/

/**
 * 대화 기록(Claude 형식)을 화면에 그릴 항목으로 바꿉니다. 도구 호출은 결과와 짝지어 상태를 붙입니다.
 * pending: 마지막 도구 호출이 승인을 기다리는지(true), 화면에서 실행 중인지('running').
 */
export function toChatItems(messages: AssistantMessage[], pending: boolean | 'running' = false, screen: ScreenResult[] = []): ChatItem[] {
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
  // 화면에서는 끝났지만 아직 컨트롤러로 보내지 않은 결과
  for (const r of screen) if (!results.has(r.id)) results.set(r.id, { content: typeof r.content === 'string' ? r.content : JSON.stringify(r.content), is_error: !r.ok })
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
        if (!r) status = !pending || !isLast ? 'error' : pending === 'running' ? 'running' : 'waiting'
        else if (r.is_error) {
          status = /declined this action|without approving|거부/.test(r.content) ? 'rejected' : 'error'
          summary = r.content
        }
        items.push({ kind: 'tool', id: u.id, name: u.name, input: u.input, status, summary, result: r?.content })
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
