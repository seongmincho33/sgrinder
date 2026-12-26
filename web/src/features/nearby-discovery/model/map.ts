import type { DiscoveredService, NearbyDevice, NetInfo, Scan } from '@/shared/api'

export type DoorKind = 'web' | 'database' | 'other'

export interface HostNode {
  /** First address, also the key */
  ip: string
  role: 'this' | 'router' | 'gateway' | 'container' | 'other' | 'quiet'
  doors: DiscoveredService[]
  /** How the other ports answered. Missing for this computer and with older agents */
  device?: NearbyDevice
}

export interface NetworkZones {
  /** The computer the agent runs on. null: it was not looked at */
  self: HostNode | null
  /** Other computers on the scanned network */
  network: HostNode[]
  /** Containers on Docker's own network */
  docker: HostNode[]
}

export const doorKey = (s: Pick<DiscoveredService, 'host' | 'port'>) => `${s.host}:${s.port}`

export function doorKind(s: DiscoveredService): DoorKind {
  if (s.base_url) return 'web'
  return s.recommendation.kind === 'Database' ? 'database' : 'other'
}

/** What the server calls itself */
export const serviceName = (s: DiscoveredService): string | null => s.openapi?.title ?? s.title ?? s.server ?? null

/** Home routers and Docker gateways usually take the first address. Only a guess, shown as one. */
const looksLikeRouter = (ip: string) => ip.endsWith('.1')

/** Puts the services found into the places of the map */
export function zones(scan: Pick<Scan, 'this_computer' | 'services' | 'presence'>): NetworkZones {
  const own = scan.services.filter((s) => s.this_computer)
  const group = (docker: boolean, role: (ip: string, quiet: boolean) => HostNode['role']) => {
    const hosts = new Map<string, HostNode>()
    const at = (ip: string) => {
      const h = hosts.get(ip) ?? { ip, role: 'other', doors: [] }
      hosts.set(ip, h)
      return h
    }
    for (const s of scan.services) if (!s.this_computer && (s.reach === 'docker') === docker) at(s.host).doors.push(s)
    for (const d of scan.presence?.devices ?? []) if ((d.reach === 'docker') === docker) at(d.host).device = d
    // An open port whose page is still being read is not a quiet device
    return [...hosts.values()]
      .map((h) => ({ ...h, role: role(h.ip, !h.doors.length && h.device?.evidence !== 'open') }))
      .sort((a, b) => toNumber(a.ip) - toNumber(b.ip))
  }
  return {
    self: scan.this_computer ? { ip: own.find((s) => s.host !== '127.0.0.1')?.host ?? own[0]?.host ?? '', role: 'this', doors: own } : null,
    network: group(false, (ip, quiet) => (looksLikeRouter(ip) ? 'router' : quiet ? 'quiet' : 'other')),
    docker: group(true, (ip) => (looksLikeRouter(ip) ? 'gateway' : 'container')),
  }
}

export const DOOR_STATES = ['open', 'closed', 'rejected', 'silent'] as const
export type DoorState = (typeof DOOR_STATES)[number]
export const STATE_TEXT = { open: 'nearbyMap.stateOpen', closed: 'nearbyMap.stateClosed', rejected: 'nearbyMap.stateRejected', silent: 'nearbyMap.stateSilent' } as const

/** Every checked port of a device with its answer, by port */
export function doorAnswers(h: HostNode, ports: number[]): { port: number; state: DoorState }[] {
  const d = h.device
  if (!d) return []
  const state = (p: number) => (d.closed.includes(p) ? 'closed' : d.rejected.includes(p) ? 'rejected' : d.silent.includes(p) ? 'silent' : 'open')
  return ports.map((port) => ({ port, state: state(port) }))
}

export type Verdict = 'closed' | 'partly' | 'silent' | 'rejected'

/** How a device looks from here. null: nothing worth saying */
export function verdict(answers: { state: DoorState }[]): Verdict | null {
  const n = (s: DoorState) => answers.filter((a) => a.state === s).length
  const blocked = n('silent') + n('rejected')
  if (!answers.length) return null
  if (blocked === answers.length) return n('rejected') ? 'rejected' : 'silent'
  if (blocked) return 'partly'
  return n('open') ? null : 'closed'
}

/** Whether devices seem to be kept apart: on the network itself, yet hardly anyone but the router can be seen */
export const looksIsolated = (scan: Pick<Scan, 'presence' | 'hosts'>) => {
  const p = scan.presence
  return !!p?.on_link && !p.unreliable && scan.hosts >= 100 && !p.devices.some((d) => !looksLikeRouter(d.host))
}

const toNumber = (ip: string) => ip.split('.').reduce((n, x) => n * 256 + Number(x), 0)

/** The network of the agent that a range lies in */
export function networkOf(cidr: string, networks: NetInfo[]) {
  if (!cidr) return undefined
  const start = toNumber(cidr.split('/')[0])
  return networks.find((n) => {
    const [net, prefix] = n.cidr.split('/')
    const first = toNumber(net)
    return start >= first && start < first + 2 ** (32 - Number(prefix))
  })
}

/** Whether a range lies in a container network of the agent */
export const isContainerRange = (cidr: string, networks: NetInfo[]) => !!networkOf(cidr, networks.filter((n) => n.container))

/** 192.168.0.23 → 192.168.0.0/24. null when it is not a bare IPv4 address */
export function wholeNetwork(text: string): string | null {
  const m = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(text.trim())
  return m && `${m[1]}.0/24`
}
