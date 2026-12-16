import type { ReactNode } from 'react'
import { StateIcon, type StateIconKind } from './state-icon'

export type StateTone = 'neutral' | 'active' | 'good' | 'warning' | 'critical'

export function StateBadge({ icon, tone, children }: { icon: StateIconKind; tone: StateTone; children: ReactNode }) {
  return (
    <span className={`state-badge state-badge--${tone}`}>
      <StateIcon kind={icon} />
      {children}
    </span>
  )
}
