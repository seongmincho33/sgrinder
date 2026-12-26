import { tx } from '@/shared/i18n'
import { StateBadge } from '@/shared/ui'
import type { Verdict } from '../model/verdict'

/** Verdict on the goals (SLO) as icon, text and color */
export function VerdictBadge({ verdict }: { verdict: Verdict }) {
  switch (verdict.level) {
    case 'pass':
      return <StateBadge icon="check" tone="good">{tx('common.passed')}</StateBadge>
    case 'warn':
      return <StateBadge icon="pause" tone="warning">{tx('testRun.warning')}</StateBadge>
    case 'fail':
      return <StateBadge icon="x" tone="critical">{tx('testRun.missedGoal')}</StateBadge>
    default:
      return <StateBadge icon="hollow" tone="neutral">{tx('testRun.noVerdict')}</StateBadge>
  }
}
