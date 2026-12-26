import { describe, expect, it } from 'vitest'
import type { AssistantMessage } from '@/shared/api'
import { appendLive, toChatItems } from './history'

describe('toChatItems', () => {
  const messages: AssistantMessage[] = [
    {
      role: 'user',
      content: [
        { type: 'text', text: '<page_context>\n화면: 테스트 상세 (/tests/1)\n</page_context>' },
        { type: 'text', text: '해석해줘' },
      ],
    },
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: '리포트를 읽자', signature: 's' },
        { type: 'text', text: '읽어 볼게요' },
        { type: 'tool_use', id: 'a', name: 'get_test', input: { test_id: '1' } },
      ],
    },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: '{}' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'b', name: 'create_test', input: {} }] },
  ]

  it('hides page context and pairs tool results', () => {
    const items = toChatItems(messages, true)
    expect(items[0]).toEqual({ kind: 'user', text: '해석해줘', page: '테스트 상세' })
    expect(items.map((i) => i.kind)).toEqual(['user', 'thinking', 'assistant', 'tool', 'tool'])
    expect(items[3]).toMatchObject({ status: 'ok' })
    expect(items[4]).toMatchObject({ status: 'waiting' })
  })

  it('marks rejected actions', () => {
    const done: AssistantMessage[] = [
      ...messages,
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b', content: 'The user declined this action', is_error: true }] },
    ]
    expect(toChatItems(done).at(-1)).toMatchObject({ status: 'rejected' })
  })
})

describe('appendLive', () => {
  it('extends the last item of the same kind', () => {
    let items = appendLive([], 'assistant', '안')
    items = appendLive(items, 'assistant', '녕')
    items = appendLive(items, 'thinking', '음')
    expect(items).toEqual([
      { kind: 'assistant', text: '안녕' },
      { kind: 'thinking', text: '음' },
    ])
  })

  it('shows a screen action as running, and as done while another action waits for approval', () => {
    const use = (name: string, id: string) => ({ type: 'tool_use', id, name, input: {} })
    const messages = [
      { role: 'user' as const, content: 'hi' },
      { role: 'assistant' as const, content: [use('set_fields', 'a'), use('create_test', 'b')] },
    ]
    const status = (p: boolean | 'running') => toChatItems(messages, p, p === true ? [{ id: 'a', ok: true, content: {} }] : []).flatMap((i) => (i.kind === 'tool' ? [i.status] : []))
    expect(status('running')).toEqual(['running', 'running'])
    expect(status(true)).toEqual(['ok', 'waiting'])
    expect(status(false)).toEqual(['error', 'error'])
  })
})
