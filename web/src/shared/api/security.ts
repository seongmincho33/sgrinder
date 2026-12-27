import type { FlawReport, SecurityHint } from './discovery'

export type SecurityStatus = 'running' | 'done' | 'failed'

/** What a check saw of its server */
export interface SecurityResult {
  address: string
  /** Where the server is, seen from the agent */
  place: 'private' | 'same_computer' | 'docker' | 'public'
  /** false: this part was not looked at, or couldn't be told */
  checked: { doors: boolean; encryption: boolean; web: boolean; version: boolean }
  findings: SecurityHint[]
  flaws: FlawReport[]
}

export interface SecurityCheck {
  id: string
  /** origin: for example https://api.example.com */
  site: { origin: string; path: string | null }
  /** The IP it connected to instead of looking up the name */
  ip: string | null
  status: SecurityStatus
  started_at_unix_ms: number
  finished_at_unix_ms: number | null
  agent: string
  error: string | null
  /** Only when done */
  result: SecurityResult | null
}

export interface SecuritySummary {
  id: string
  origin: string
  status: SecurityStatus
  started_at_unix_ms: number
  agent: string
  error: string | null
  /** Findings, and how many of them are marked "check" */
  found: number
  to_check: number
}

/** What the form offers */
export interface SecurityOptions {
  /** Servers that load tests were aimed at */
  servers: { address: string; ip: string | null; test_id: string; test_name: string }[]
  /** Agents that can check right now. localhost: there it means the computer, not a container */
  agents: { id: string; name: string; localhost: boolean }[]
  load_test_running: boolean
}

export interface SecurityRequest {
  address: string
  ip?: string
  agent_id?: string
}
