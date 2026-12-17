import type { AgentState } from '@/shared/api'
import { StateBadge, type StateIconKind, type StateTone } from '@/shared/ui'

const LOOK: Record<AgentState, [string, StateIconKind, StateTone]> = {
  ready: ['대기', 'hollow', 'good'],
  busy: ['테스트 중', 'pulse', 'active'],
  offline: ['연결 끊김', 'slash', 'neutral'],
  updating: ['업데이트 중', 'sync', 'warning'],
}

export function AgentStateBadge({ state }: { state: AgentState }) {
  const [label, icon, tone] = LOOK[state]
  return (
    <StateBadge icon={icon} tone={tone}>
      {label}
    </StateBadge>
  )
}
