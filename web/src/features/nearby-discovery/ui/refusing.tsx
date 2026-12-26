import type { DiscoveryAgent } from '@/shared/api'
import { tx } from '@/shared/i18n'

/** Agents that can't look around, and why */
export function Refusing({ agents }: { agents: DiscoveryAgent[] }) {
  return (
    <>
      {agents.some((a) => !a.supported) && <p>{tx('nearbyDiscovery.thisAgentIsAnOlder')} ({agents.filter((a) => !a.supported).map((a) => a.name).join(', ')})</p>}
      {agents.some((a) => a.supported && !a.allowed) && <p>{tx('nearbyDiscovery.thisAgentWasStartedWith')} ({agents.filter((a) => a.supported && !a.allowed).map((a) => a.name).join(', ')})</p>}
    </>
  )
}
