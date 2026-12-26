import { useSecurity } from '@/entities/security'
import { tx } from '@/shared/i18n'
import { countFindings, nothingLookedAt } from '../model/parts'

/** One line on the report about a check that ran or is running. Nothing if there was none */
export function SecurityLine({ testId, onOpen }: { testId: string; onOpen(): void }) {
  const check = useSecurity(testId).data?.check
  if (!check) return null
  const n = countFindings(check)
  const text =
    check.status === 'running' ? tx('security.running')
    : check.status === 'failed' || nothingLookedAt(check) ? tx('security.didNotRun')
    : n ? tx('security.found', { n })
    : tx('security.none')
  return (
    <div className={`security-line${check.status === 'done' && n ? ' is-found' : ''}`} data-ui="security-line">
      <span><strong>{tx('security.title')}</strong> {text}</span>
      <button type="button" className="link-btn" onClick={onOpen}>{tx('common.details')}</button>
    </div>
  )
}
