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
      /* use the status text if the body is not JSON */
    }
    throw new ApiError(res.status, msg)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

/** After a disconnect, reconnects after 1s, 2s, 4s … up to 10s. The server sends a snapshot again on every reconnect. */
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

const enc = encodeURIComponent
const qs = (o: object) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== '') p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}

export const httpApi: SgrinderApi = {
  listTests: (q) => request('GET', `/api/tests${qs(q)}`),
  getTest: (id) => request('GET', `/api/tests/${enc(id)}`),
  createTest: (req) => request('POST', '/api/tests', req),
  updateTest: (id, req) => request('PUT', `/api/tests/${enc(id)}`, req),
  startTest: (id, scheduledAt) =>
    request('POST', `/api/tests/${enc(id)}/start`, { scheduled_at_unix_ms: scheduledAt ?? null }),
  stopTest: (id) => request('POST', `/api/tests/${enc(id)}/stop`),
  deleteTests: (ids) => request('POST', '/api/tests/delete', { ids }),
  setComment: (id, comment) => request('PUT', `/api/tests/${enc(id)}/comment`, { comment }),
  setBaseline: (id, baseline) => request('PUT', `/api/tests/${enc(id)}/baseline`, { baseline }),
  subscribe,

  listSecurity: () => request('GET', '/api/security'),
  getSecurity: (id) => request('GET', `/api/security/${enc(id)}`),
  securityOptions: (test) => request('GET', `/api/security/options${test ? `?test=${enc(test)}` : ''}`),
  startSecurity: (r) => request('POST', '/api/security', { ...r, confirmed: true }),
  deleteSecurity: (id) => request('DELETE', `/api/security/${enc(id)}`),

  listConnections: () => request('GET', '/api/connection'),
  getConnection: (id) => request('GET', `/api/connection/${enc(id)}`),
  connectionOptions: () => request('GET', '/api/connection/options'),
  startConnection: (r) => request('POST', '/api/connection', r),
  stopConnection: (id) => request('POST', `/api/connection/${enc(id)}/stop`),
  deleteConnection: (id) => request('DELETE', `/api/connection/${enc(id)}`),

  listScripts: () => request('GET', '/api/scripts'),
  getScript: (path, revision) => request('GET', `/api/scripts/file${qs({ path, revision })}`),
  saveScript: (path, content, message) =>
    request<{ revision: number }>('PUT', '/api/scripts/file', { path, content, message }).then((r) => r.revision),
  createFolder: (path) => request('POST', '/api/scripts/folder', { path }),
  deleteScripts: (paths) => request('POST', '/api/scripts/delete', { paths }),
  listRevisions: (path) => request('GET', `/api/scripts/revisions${qs({ path })}`),
  validateScript: (content, target_hosts, o) =>
    request('POST', '/api/scripts/validate', { content, target_hosts, path: o?.path ?? null, env: o?.env ?? [], param: o?.param ?? '' }),
  listEnv: () => request('GET', '/api/env'),
  saveEnv: (vars) => request('PUT', '/api/env', vars),

  listAgents: () => request('GET', '/api/agents'),
  setAgentApproved: (id, approved) => request('PUT', `/api/agents/${enc(id)}/approved`, { approved }),
  stopAgents: (ids) => request('POST', '/api/agents/stop', { ids }),
  updateAgents: (ids) => request('POST', '/api/agents/update', { ids }),
  agentMonitor: (id) => request('GET', `/api/agents/${enc(id)}/monitor`),
}
