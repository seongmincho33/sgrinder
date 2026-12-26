import type { FlawReport, SecurityHint } from './discovery'

/** What the security check says about one server of a test */
export interface SecuritySite {
  /** As in the script, for example https://api.example.com */
  origin: string
  address: string | null
  /** Where the server is, seen from the agent */
  place: 'private' | 'same_computer' | 'docker' | 'public' | null
  error: string | null
  /** false: this part was not looked at, or couldn't be told */
  checked: { doors: boolean; encryption: boolean; web: boolean; version: boolean }
  findings: SecurityHint[]
  flaws: FlawReport[]
}

export interface SecurityCheck {
  status: 'running' | 'done' | 'failed'
  started_at_unix_ms: number
  finished_at_unix_ms: number | null
  agent: string | null
  error: string | null
  sites: SecuritySite[]
  flaws_date: string | null
}

export interface SecurityState {
  /** null: never checked */
  check: SecurityCheck | null
  /** Servers a check would look at */
  targets: string[]
}
