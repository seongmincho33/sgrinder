import { ApiError, type LiveHandlers, type LiveSubscription, type SgrinderApi } from './client'
import type { LiveEvent } from './types'

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    let msg = res.statusText
    try {
      const j = (await res.json()) as { error?: string }
      if (j.error) msg = j.error
    } catch {
      /* 본문이 JSON 이 아니면 상태 문구를 씀 */
    }
    throw new ApiError(res.status, msg)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

/** 끊기면 1s, 2s, 4s … 최대 10s 간격으로 다시 접속. 재접속 때마다 서버가 snapshot 을 다시 보냄. */
function subscribe(id: string, h: LiveHandlers): LiveSubscription {
  let ws: WebSocket | null = null
  let closed = false
  let retry = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let finished = false

  const connect = () => {
    if (closed) return
    h.onConnection?.('connecting')
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    ws = new WebSocket(`${proto}://${location.host}/api/tests/${encodeURIComponent(id)}/live`)
    ws.onopen = () => {
      retry = 0
      h.onConnection?.('open')
    }
    ws.onmessage = (m) => {
      let e: LiveEvent
      try {
        e = JSON.parse(m.data as string) as LiveEvent
      } catch {
        return
      }
      if (e.type === 'report') finished = true
      h.onEvent(e)
    }
    ws.onclose = () => {
      h.onConnection?.('closed')
      if (closed || finished) return
      const delay = Math.min(10_000, 1000 * 2 ** retry++)
      timer = setTimeout(connect, delay)
    }
  }
  connect()

  return {
    close() {
      closed = true
      clearTimeout(timer)
      ws?.close()
    },
  }
}

export const httpApi: SgrinderApi = {
  listTests: () => request('GET', '/api/tests'),
  getTest: (id) => request('GET', `/api/tests/${encodeURIComponent(id)}`),
  createTest: (req) => request('POST', '/api/tests', req),
  stopTest: (id) => request('POST', `/api/tests/${encodeURIComponent(id)}/stop`),
  checkScript: (script) => request('POST', '/api/scripts/check', { script }),
  subscribe,
}
