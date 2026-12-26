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

/** One test to try next. The link only opens the new-test screen with values filled in; a person saves and runs it */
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
