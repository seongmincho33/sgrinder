import { Link } from 'react-router'
import type { TestConfig } from '@/shared/api'
import { applyPatch, loadShape, nextTestHref, type NextTest } from '@/entities/test-run'
import { tx } from '@/shared/i18n'
import './run-insights.css'

const WHY: Record<NextTest['reason'], string> = {
  'more-agents': tx('insight.nextMoreAgents'),
  'more-vusers': tx('insight.nextMoreVusers'),
  'start-small': tx('insight.nextStartSmall'),
  repeat: tx('insight.nextRepeat'),
  'longer-drift': tx('insight.nextLongerDrift'),
  'hold-limit': tx('insight.nextHoldLimit'),
  lower: tx('insight.nextLower'),
  longer: tx('insight.nextLonger'),
  higher: tx('insight.nextHigher'),
}

/** 다음에 해 볼 테스트 하나. 링크는 값을 채운 새 테스트 화면을 열 뿐, 저장과 실행은 사람이 누름 */
export function NextTestCard({ testId, config, next }: { testId: string; config: TestConfig; next: NextTest }) {
  const to = applyPatch(config, next.patch)
  const agents = to.agents !== config.agents ? ` · ${tx('insight.nAgents', { n: to.agents })}` : ''
  return (
    <div className="next-test" data-ui="next-test">
      <div className="finding__body">
        <strong>{tx('insight.nextTitle')}</strong>
        <span>{WHY[next.reason]}</span>
        <span className="next-test__shape">
          {loadShape(to)}
          {agents}
        </span>
      </div>
      <Link className="btn btn--sm" data-ui="next-test-open" to={nextTestHref(testId, next.patch)}>{tx('insight.nextOpen')}</Link>
    </div>
  )
}
