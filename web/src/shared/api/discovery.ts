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
  networks: NetInfo[]
}

export type ScanStatus = 'running' | 'done' | 'failed' | 'cancelled'

export interface DiscoveryOverview {
  enabled: boolean
  persisted: boolean
  default_ports: number[]
  rate: number
  agents: DiscoveryAgent[]
  scans: {
    id: string
    agent_id: string
    cidr: string
    status: ScanStatus
    started_at_unix_ms: number
    finished_at_unix_ms: number | null
    services: number
  }[]
}

export interface ScanPlan {
  agent_id: string
  agent_name: string
  cidr: string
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
  recommendation: Recommendation
}

export interface Scan {
  id: string
  agent_id: string
  cidr: string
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
}

export interface ScanInput {
  agent_id?: string
  cidr?: string
  ports?: number[]
}

export const discoveryApi = {
  overview: () => requestJson<DiscoveryOverview>('GET', '/api/discovery'),
  setEnabled: (enabled: boolean) => requestJson<{ enabled: boolean }>('PUT', '/api/discovery/settings', { enabled }),
  plan: (i: ScanInput) => requestJson<ScanPlan>('POST', '/api/discovery/plan', i),
  start: (i: ScanInput) => requestJson<Scan>('POST', '/api/discovery/scans', { ...i, authorized: true }),
  get: (id: string) => requestJson<Scan>('GET', `/api/discovery/scans/${encodeURIComponent(id)}`),
  cancel: (id: string) => requestJson<{ ok: boolean }>('POST', `/api/discovery/scans/${encodeURIComponent(id)}/cancel`),
}
