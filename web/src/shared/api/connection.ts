export type ConnStep = 'name' | 'port' | 'encryption' | 'answer' | 'content'
export type ConnState = 'ok' | 'warn' | 'fail' | 'unknown' | 'skipped' | 'not_reached'

/** Codes that have an explanation (connCode.* in the messages) */
export type ConnProblem =
  | 'no_name' | 'dns_down'
  | 'refused' | 'silent' | 'unreachable' | 'some_dead'
  | 'not_tls' | 'tls_failed' | 'cert_dates' | 'cert_name' | 'cert_untrusted' | 'cert_expiring' | 'cert_unknown'
  | 'needs_login' | 'no_page' | 'too_many' | 'server_error' | 'gateway' | 'needs_https' | 'not_http' | 'loop' | 'no_reply' | 'cut'
  | 'text_missing' | 'text_unknown' | 'empty' | 'default_page' | 'error_page'
export type ConnCode = ConnProblem | 'ok' | 'not_reached' | 'literal' | 'pinned' | 'plain' | 'text_found' | 'look'

/** From good to bad */
export type ConnVerdict = 'good' | 'warn' | 'uneven' | 'flaky' | 'fail'

export interface ConnStage {
  step: ConnStep
  state: ConnState
  code: ConnCode
  ms: number | null
  /** What the system said, in English */
  detail: string | null
}

export interface ConnPath {
  /** Where it ended up after the hops */
  url: string
  hops: { from: string; status: number; to: string }[]
  /** In order. Fewer than 5 while the agent is on its way */
  stages: ConnStage[]
  notes: ('localhost_in_docker' | 'docker_host' | 'docker_between')[]
  seen: {
    /** Each address of the name, and how its port answered */
    addresses: [string, ConnCode | null][]
    address: string | null
    from: string | null
    tls_version: string | null
    /** First and last second, Unix time */
    certificate: [number, number] | null
    status: number | null
    server: string | null
    content_type: string | null
    title: string | null
    text: string | null
    keeps_open: boolean | null
  }
}

/** One more try with a new connection. code null: worked */
export interface ConnTry {
  at_ms: number
  address: string | null
  name_ms: number | null
  connect_ms: number | null
  tls_ms: number | null
  reply_ms: number | null
  total_ms: number
  status: number | null
  code: ConnProblem | null
  resent: number | null
  rtt_ms: number | null
}

export interface ConnSteady {
  tries: number
  failed: number
  reasons: Partial<Record<ConnProblem, number>>
  fastest_ms: number | null
  median_ms: number | null
  slowest_ms: number | null
  slow: number
  resent: number | null
}

/** What one agent sees */
export interface ConnView {
  agent_id: string
  agent: string
  running: boolean
  error: string | null
  path: ConnPath | null
  tries: ConnTry[]
  verdict: ConnVerdict | null
  steady: ConnSteady | null
}

export interface ConnectionCheck {
  id: string
  url: string
  ip: string | null
  expect: string | null
  /** Tries that were asked for */
  tries: number
  status: 'running' | 'done' | 'failed'
  started_at_unix_ms: number
  finished_at_unix_ms: number | null
  views: ConnView[]
}

export interface ConnectionSummary {
  id: string
  url: string
  status: ConnectionCheck['status']
  started_at_unix_ms: number
  agents: string[]
  error: string | null
  /** The worst one of all agents */
  verdict: ConnVerdict | null
  agents_differ: boolean
}

export interface ConnectionOptions {
  /** Servers that load tests were aimed at */
  servers: { address: string; ip: string | null; test_name: string }[]
  /** Agents that can check right now */
  agents: {
    id: string
    name: string
    /** false: in a container, where localhost is the container itself */
    localhost_is_computer: boolean
  }[]
  max_agents: number
  load_test_running: boolean
}

export interface ConnectionRequest {
  address: string
  ip?: string
  expect?: string
  tries?: number
  /** Empty: all that can, up to max_agents */
  agent_ids?: string[]
}
