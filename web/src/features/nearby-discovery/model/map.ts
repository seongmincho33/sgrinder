import type { DiscoveredService, NetInfo, Scan } from '@/shared/api'

export type DoorKind = 'web' | 'database' | 'other'

export interface HostNode {
  /** First address, also the key */
  ip: string
  role: 'this' | 'router' | 'container' | 'other'
  doors: DiscoveredService[]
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
export function zones(scan: Pick<Scan, 'this_computer' | 'services'>): NetworkZones {
  const own = scan.services.filter((s) => s.this_computer)
  const group = (list: DiscoveredService[], role: (ip: string) => HostNode['role']) => {
    const hosts = new Map<string, HostNode>()
    for (const s of list) {
      const h = hosts.get(s.host) ?? { ip: s.host, role: role(s.host), doors: [] }
      h.doors.push(s)
      hosts.set(s.host, h)
    }
    return [...hosts.values()]
  }
  const rest = scan.services.filter((s) => !s.this_computer)
  return {
    self: scan.this_computer ? { ip: own.find((s) => s.host !== '127.0.0.1')?.host ?? own[0]?.host ?? '', role: 'this', doors: own } : null,
    network: group(rest.filter((s) => s.reach !== 'docker'), (ip) => (looksLikeRouter(ip) ? 'router' : 'other')),
    docker: group(rest.filter((s) => s.reach === 'docker'), () => 'container'),
  }
}

const toNumber = (ip: string) => ip.split('.').reduce((n, x) => n * 256 + Number(x), 0)

/** Whether a range lies in a container network of the agent */
export function isContainerRange(cidr: string, networks: NetInfo[]) {
  if (!cidr) return false
  const start = toNumber(cidr.split('/')[0])
  return networks.some((n) => {
    const [net, prefix] = n.cidr.split('/')
    const first = toNumber(net)
    return n.container && start >= first && start < first + 2 ** (32 - Number(prefix))
  })
}

/** 192.168.0.23 → 192.168.0.0/24. null when it is not a bare IPv4 address */
export function wholeNetwork(text: string): string | null {
  const m = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(text.trim())
  return m && `${m[1]}.0/24`
}
