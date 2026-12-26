import type { DiscoveryAgent } from '@/shared/api'

/** network: a computer on a real network. docker: a container that only sees Docker's inner network */
export type Viewpoint = 'network' | 'docker'

/** What to do from there, from the quietest to the loudest */
export type Task = 'count' | 'computer' | 'network'

export function viewpointOf(a: DiscoveryAgent): Viewpoint {
  return a.networks.some((n) => n.container) && !a.networks.some((n) => n.private && !n.container) ? 'docker' : 'network'
}

/** Agents that can look around. Those on a real network first, because that is what people expect to see */
export function lookouts(agents: DiscoveryAgent[]): DiscoveryAgent[] {
  const rank = (a: DiscoveryAgent) => (viewpointOf(a) === 'docker' ? 2 : 0) + (a.state === 'ready' ? 0 : 1)
  return agents.filter((a) => a.supported && a.allowed).sort((a, b) => rank(a) - rank(b))
}

/** The range an agent sees by itself */
export const ownRange = (a: DiscoveryAgent) => (a.networks.find((n) => n.private && !n.container) ?? a.networks.find((n) => n.private))?.suggested ?? ''

export function tasksOf(a: DiscoveryAgent): Task[] {
  // A container can't read the list of neighbors of the computer around it
  return viewpointOf(a) === 'docker' ? ['computer', 'network'] : ['count', 'computer', 'network']
}
