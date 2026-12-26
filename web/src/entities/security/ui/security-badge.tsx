import type { SecurityStatus } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { StateBadge } from '@/shared/ui'

/** "Done" is neutral, not green: a finished check never means that the server is safe */
export function SecurityBadge({ status }: { status: SecurityStatus }) {
  if (status === 'running') return <StateBadge icon="pulse" tone="active">{tx('security.statusRunning')}</StateBadge>
  if (status === 'failed') return <StateBadge icon="x" tone="critical">{tx('security.statusFailed')}</StateBadge>
  return <StateBadge icon="check" tone="neutral">{tx('security.statusDone')}</StateBadge>
}
