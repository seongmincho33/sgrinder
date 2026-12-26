import { ApiError } from './client'

/** Claude Messages API 형식의 대화. 브라우저가 들고 있다가 매번 통째로 컨트롤러에 보냅니다. */
export interface AssistantMessage {
  role: 'user' | 'assistant'
  content: string | AssistantBlock[]
}

/** 내용 블록. thinking 서명 같은 필드는 손대지 않고 그대로 돌려보내야 해서 열어 둡니다. */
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
  /** 키 끝 4자리. 키 자체는 브라우저로 오지 않습니다. */
  key_hint: string | null
  model: string
  models: AssistantModel[]
  /** 컨트롤러를 재시작해도 키가 남는지 (--data-dir 사용 여부) */
  persisted: boolean
}

/** 실제 트래픽을 보내기 전에 사용자 승인을 받는 작업 */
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
  /** 화면 언어 코드. 메시지만으로 언어를 알 수 없을 때 이 언어로 답함 */
  language?: string
  title?: string
  test_id?: string
  script_path?: string
  agent_id?: string
  /** 튜토리얼 중이면 단계 ("5/8 start") */
  tutorial?: string
}

export type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_start'; id: string; name: string; input: unknown }
  | { type: 'tool_end'; id: string; name: string; ok: boolean; summary: string }
  | { type: 'confirm'; items: ConfirmItem[] }
  /** 이 브라우저가 화면에서 실행하고 결과를 screen_results 로 돌려줄 도구 호출 */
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

/** 줄 단위 JSON(NDJSON) 스트림을 이벤트로 나눕니다. */
export function splitNdjson(buffer: string): { events: ChatEvent[]; rest: string } {
  const lines = buffer.split('\n')
  const rest = lines.pop() ?? ''
  const events: ChatEvent[] = []
  for (const l of lines) {
    if (!l.trim()) continue
    try {
      events.push(JSON.parse(l) as ChatEvent)
    } catch {
      /* 깨진 줄은 버림 */
    }
  }
  return { events, rest }
}

export const assistantApi = {
  getSettings: () => json<AssistantSettings>('GET', '/api/assistant/settings'),
  saveSettings: (b: { api_key?: string; model?: string }) =>
    json<{ settings: AssistantSettings; warning: string | null }>('PUT', '/api/assistant/settings', b),
  deleteKey: () => json<AssistantSettings>('DELETE', '/api/assistant/settings/key'),

  /** 응답을 스트리밍으로 받으며 이벤트마다 onEvent 를 부릅니다. */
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
        /* 본문이 JSON 이 아님 */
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
