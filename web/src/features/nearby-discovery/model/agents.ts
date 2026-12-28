import type { DiscoveryAgent, NetInfo } from '@/shared/api'

/** An agent in a container that only sees the container's own network */
export const inContainer = (a: DiscoveryAgent) => a.networks.some((n) => n.container) && !a.networks.some((n) => n.private && !n.container)

/** Agents that can look around. Idle ones on a real network first */
export function lookouts(agents: DiscoveryAgent[]): DiscoveryAgent[] {
  const rank = (a: DiscoveryAgent) => (inContainer(a) ? 2 : 0) + (a.state === 'ready' ? 0 : 1)
  return agents.filter((a) => a.supported && a.allowed).sort((a, b) => rank(a) - rank(b))
}

/** The range an agent sees by itself */
export const ownRange = (a: DiscoveryAgent) => (a.networks.find((n) => n.private && !n.container) ?? a.networks.find((n) => n.private))?.suggested ?? ''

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

/** 192.168.0.23 → 192.168.0.0/24. null when it is not a bare IPv4 address */
export function wholeNetwork(text: string): string | null {
  const m = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(text.trim())
  return m && `${m[1]}.0/24`
}
