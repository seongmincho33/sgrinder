import { requestJson } from './request'

export interface NetInfo {
  iface: string
  addr: string
  cidr: string
  suggested: string
  private: boolean
  container: boolean
}

export interface DiscoveryAgent {
  id: string
  name: string
  host: string
  region: string
  state: 'ready' | 'busy' | 'offline' | string
  approved: boolean
  /** Whether this version supports discovery */
  supported: boolean
  /** Whether it does not refuse through --no-discovery */
  allowed: boolean
  /** Addresses of the computer it runs on. null: too old to scan it, empty: in a container that can't reach it */
  computer: string[] | null
  networks: NetInfo[]
}

export type ScanStatus = 'running' | 'done' | 'failed' | 'cancelled'

export interface DiscoveryOverview {
  enabled: boolean
  persisted: boolean
  default_ports: number[]
  rate: number
  /** Newest entry of the list of known flaws, YYYY-MM-DD */
  flaws_date: string
  agents: DiscoveryAgent[]
  scans: {
    id: string
    agent_id: string
    cidr: string
    this_computer: boolean
    status: ScanStatus
    started_at_unix_ms: number
    finished_at_unix_ms: number | null
    services: number
  }[]
}

export type ScanScope = 'computer' | 'network'

export interface ScanPlan {
  agent_id: string
  agent_name: string
  /** Empty when only the agent's computer is scanned */
  cidr: string
  this_computer: boolean
  hosts: number
  ports: number[]
  rate: number
  estimated_secs: number
  own_addrs: string[]
}

export interface Recommendation {
  kind: string
  reason: string
  endpoints: string[]
  script: string | null
  script_path: string
}

export type HintId =
  | 'docker_api_open'
  | 'telnet_open'
  | 'db_open'
  | 'search_open'
  | 'actuator_open'
  | 'directory_listing'
  | 'api_docs_visible'
  | 'version_visible'
  | 'old_version'
  // Only from the security check of a tested server
  | 'remote_open'
  | 'admin_open'
  | 'plain_http'
  | 'cert_expired'
  | 'cert_expiring'
  | 'cert_name'
  | 'cert_untrusted'
  | 'old_tls'
  | 'missing_headers'
  | 'cookie_flags'

/** Something worth checking that a scan or a security check saw. Never proof of a hole. */
export interface SecurityHint {
  id: HintId
  level: 'check' | 'note'
  detail: string | null
}

export type FlawSeverity = 'critical' | 'high' | 'medium' | 'low'

/** What the list of known flaws says about one program that told its version */
export interface FlawReport {
  name: string
  version: string
  /** Linux distribution it was packaged by: may be patched without a new number */
  distro: string | null
  total: number
  /** How many of them were used in real attacks */
  exploited: number
  worst: FlawSeverity | null
  fixed_in: string | null
  /** The most serious ones first, not always all */
  flaws: { id: string; severity: FlawSeverity; summary: string; exploited: boolean; fixed: string | null }[]
}

/** Devices the agent's computer already knows, or why it can't tell */
export type KnownNeighbors = { result: 'counted'; devices: number; router: boolean } | { result: 'container' | 'no_network' | 'unreadable' }

export interface DiscoveredService {
  host: string
  port: number
  scheme: string
  base_url: string
  status: number | null
  server: string | null
  title: string | null
  content_type: string | null
  latency_ms: number | null
  health: { path: string; status: number; latency_ms: number }[]
  openapi: {
    source: string
    spec: string
    title: string | null
    version: string | null
    total_endpoints: number
    endpoints: { method: string; path: string; summary: string | null; needs_input: boolean }[]
  } | null
  error: string | null
  is_self: boolean
  /** Runs on the same computer as the agent */
  this_computer: boolean
  /** Who can reach it, as far as the agent can tell */
  reach: 'network' | 'local_only' | 'docker_host' | 'docker'
  hints: SecurityHint[]
  /** Empty: no program told a version that the list covers */
  flaws: FlawReport[]
  recommendation: Recommendation
}

/** Another device that is certainly there, and how each checked port without a server answered */
export interface NearbyDevice {
  host: string
  /** open: a port was open. refused: it refused a connection. neighbor: seen on the network, but no port answered */
  evidence: 'open' | 'refused' | 'neighbor'
  reach: DiscoveredService['reach']
  /** Nothing listens here */
  closed: number[]
  /** A firewall said "not allowed" */
  rejected: number[]
  /** No answer at all */
  silent: number[]
}

export interface NetworkPresence {
  devices: NearbyDevice[]
  /** Addresses that may be empty, off or blocked */
  unknown: number
  /** Those of them that a router on the way turned down */
  unreachable: number
  /** The agent's computer is part of the scanned network */
  on_link: boolean
  /** Something in between refuses for nearly everyone, so refusals were ignored */
  unreliable: boolean
}

export interface Scan {
  id: string
  agent_id: string
  cidr: string
  this_computer: boolean
  ports: number[]
  rate: number
  hosts: number
  status: ScanStatus
  error: string | null
  started_at_unix_ms: number
  finished_at_unix_ms: number | null
  phase: 'connect' | 'http' | string
  done: number
  total: number
  open: number
  services: DiscoveredService[]
  /** null: not that far yet, no network was scanned, or an older agent */
  presence: NetworkPresence | null
}

export interface ScanInput {
  scope?: ScanScope
  agent_id?: string
  cidr?: string
  ports?: number[]
}

export const discoveryApi = {
  overview: () => requestJson<DiscoveryOverview>('GET', '/api/discovery'),
  setEnabled: (enabled: boolean) => requestJson<{ enabled: boolean }>('PUT', '/api/discovery/settings', { enabled }),
  countNeighbors: (agent_id: string) => requestJson<KnownNeighbors>('POST', '/api/discovery/neighbors', { agent_id }),
  publicAddress: (agent_id: string) => requestJson<{ address: string }>('POST', '/api/discovery/public-address', { agent_id }),
  updateFlaws: () => requestJson<{ flaws_date: string }>('POST', '/api/discovery/flaws/update'),
  plan: (i: ScanInput) => requestJson<ScanPlan>('POST', '/api/discovery/plan', i),
  start: (i: ScanInput) => requestJson<Scan>('POST', '/api/discovery/scans', { ...i, authorized: true }),
  get: (id: string) => requestJson<Scan>('GET', `/api/discovery/scans/${encodeURIComponent(id)}`),
  cancel: (id: string) => requestJson<{ ok: boolean }>('POST', `/api/discovery/scans/${encodeURIComponent(id)}/cancel`),
}
