import type { AgentState } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { StateBadge, type StateIconKind, type StateTone } from '@/shared/ui'

const LOOK: Record<AgentState, [string, StateIconKind, StateTone]> = {
  ready: [tx('agent.idle'), 'hollow', 'good'],
  busy: [tx('agent.runningATest'), 'pulse', 'active'],
  offline: [tx('agent.disconnected'), 'slash', 'neutral'],
  updating: [tx('agent.updating'), 'sync', 'warning'],
}

export function AgentStateBadge({ state }: { state: AgentState }) {
  const [label, icon, tone] = LOOK[state]
  return (
    <StateBadge icon={icon} tone={tone}>
      {label}
    </StateBadge>
  )
}
