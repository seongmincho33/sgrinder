import { StateBadge } from '@/shared/ui'
import type { Verdict } from '../model/verdict'

/** 목표(SLO) 판정을 아이콘·글자·색으로 */
export function VerdictBadge({ verdict }: { verdict: Verdict }) {
  switch (verdict.level) {
    case 'pass':
      return <StateBadge icon="check" tone="good">통과</StateBadge>
    case 'warn':
      return <StateBadge icon="pause" tone="warning">주의</StateBadge>
    case 'fail':
      return <StateBadge icon="x" tone="critical">목표 미달</StateBadge>
    default:
      return <StateBadge icon="hollow" tone="neutral">판정 없음</StateBadge>
  }
}
