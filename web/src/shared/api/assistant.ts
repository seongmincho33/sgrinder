import { ApiError } from './client'

/** Conversation in the format of the Claude Messages API. The browser keeps it and sends all of it to the controller every time. */
export interface AssistantMessage {
  role: 'user' | 'assistant'
  content: string | AssistantBlock[]
}

/** Content block. Left open because fields such as the thinking signature must be sent back untouched. */
export type AssistantBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string; signature?: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }
  | { type: string; [k: string]: unknown }

export interface AssistantModel {
  id: string
  label: string
}

export interface AssistantSettings {
  configured: boolean
  /** Last 4 characters of the key. The key itself never reaches the browser. */
  key_hint: string | null
  model: string
  models: AssistantModel[]
  /** Whether the key survives a controller restart (whether --data-dir is used) */
  persisted: boolean
}

/** An action that needs the user's approval before it sends real traffic */
export interface ConfirmItem {
  id: string
  tool: string
  title: string
  details: [string, string][]
  targets: string[]
  new_targets: string[]
  script: string | null
  warnings: string[]
}

export interface ScreenCall {
  id: string
  name: string
  input: unknown
}

export interface ScreenResult {
  id: string
  ok: boolean
  content: unknown
}

export interface PageContext {
  path: string
  /** UI language code. The reply uses this language when the message alone does not tell */
  language?: string
  title?: string
  test_id?: string
  script_path?: string
  agent_id?: string
  /** The step, during the tutorial ("5/8 start") */
  tutorial?: string
}

export type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_start'; id: string; name: string; input: unknown }
  | { type: 'tool_end'; id: string; name: string; ok: boolean; summary: string }
  | { type: 'confirm'; items: ConfirmItem[] }
  /** Tool calls that this browser runs on the screen and answers through screen_results */
  | { type: 'screen'; calls: ScreenCall[] }
  | { type: 'notice'; message: string }
  | { type: 'error'; message: string }
  | { type: 'done'; messages: AssistantMessage[]; pending: boolean; model: string }

export interface ChatRequest {
  messages: AssistantMessage[]
  input?: string
  context?: PageContext
  decisions?: { id: string; approved: boolean }[]
  screen_results?: ScreenResult[]
}

async function json<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  const data = text ? (JSON.parse(text) as T & { error?: string }) : (undefined as T)
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string } | undefined)?.error ?? res.statusText)
  return data
}

/** Splits a stream of JSON lines (NDJSON) into events. */
export function splitNdjson(buffer: string): { events: ChatEvent[]; rest: string } {
  const lines = buffer.split('\n')
  const rest = lines.pop() ?? ''
  const events: ChatEvent[] = []
  for (const l of lines) {
    if (!l.trim()) continue
    try {
      events.push(JSON.parse(l) as ChatEvent)
    } catch {
      /* drop damaged lines */
    }
  }
  return { events, rest }
}

export const assistantApi = {
  getSettings: () => json<AssistantSettings>('GET', '/api/assistant/settings'),
  saveSettings: (b: { api_key?: string; model?: string }) =>
    json<{ settings: AssistantSettings; warning: string | null }>('PUT', '/api/assistant/settings', b),
  deleteKey: () => json<AssistantSettings>('DELETE', '/api/assistant/settings/key'),

  /** Receives the response as a stream and calls onEvent for each event. */
  async chat(req: ChatRequest, onEvent: (e: ChatEvent) => void, signal?: AbortSignal): Promise<void> {
    const res = await fetch('/api/assistant/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
      signal,
    })
    if (!res.ok || !res.body) {
      let msg = res.statusText
      try {
        msg = ((await res.json()) as { error?: string }).error ?? msg
      } catch {
        /* the body is not JSON */
      }
      throw new ApiError(res.status, msg)
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    let buf = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buf += value
      const { events, rest } = splitNdjson(buf)
      buf = rest
      events.forEach(onEvent)
    }
    splitNdjson(buf + '\n').events.forEach(onEvent)
  },
}
