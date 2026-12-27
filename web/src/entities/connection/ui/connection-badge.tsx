import type { ConnectionCheck, ConnVerdict } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { StateBadge, type StateIconKind, type StateTone } from '@/shared/ui'

const LOOK: Record<ConnVerdict, [StateIconKind, StateTone]> = {
  good: ['check', 'good'],
  warn: ['dot', 'warning'],
  uneven: ['sync', 'warning'],
  flaky: ['slash', 'critical'],
  fail: ['x', 'critical'],
}

/** What came out, or that it is still running */
export function ConnectionBadge({ status, verdict }: { status: ConnectionCheck['status']; verdict: ConnVerdict | null }) {
  if (status === 'running') return <StateBadge icon="pulse" tone="active">{tx('security.statusRunning')}</StateBadge>
  if (!verdict) return <StateBadge icon="x" tone="neutral">{tx('security.statusFailed')}</StateBadge>
  const [icon, tone] = LOOK[verdict]
  return <StateBadge icon={icon} tone={tone}>{tx(`conn.${verdict}`)}</StateBadge>
}
