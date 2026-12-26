import type { DiscoveredService } from '@/shared/api'
import { FlawReportCard } from '@/entities/security'
import { tx } from '@/shared/i18n'
import { Alert, Button } from '@/shared/ui'
import { daysOld, STALE_DAYS } from '../model/flaws'
import { useUpdateFlaws } from '../model/queries'

/** What public lists say about the versions this server told. Reasons to check, never proof */
export function FlawList({ svc, date }: { svc: DiscoveredService; date: string }) {
  const update = useUpdateFlaws()
  const old = daysOld(date)
  return (
    <div className="flaws" data-ui="nearby-flaws">
      <h3>{tx('nearbyMap.flawTitle')}</h3>
      {svc.flaws.length ? svc.flaws.map((r) => <FlawReportCard key={r.name} r={r} />) : <p>{tx('nearbyMap.flawUnknown')}</p>}
      {svc.flaws.some((r) => r.total > 0) && (
        <>
          <p>{tx('nearbyMap.flawWhat')}</p>
          <p>{tx('nearbyMap.flawMaybe')}</p>
        </>
      )}
      {old > STALE_DAYS && <Alert tone="warning">{tx('nearbyMap.flawStale', { n: old })}</Alert>}
      <div className="flaws__source">
        <p>{tx('nearbyMap.flawDate', { date })}</p>
        <Button size="sm" disabled={update.isPending} title={tx('nearbyMap.flawUpdateNote')} onClick={() => update.mutate()}>{tx('nearbyMap.flawUpdate')}</Button>
        <p>{tx('nearbyMap.flawUpdateNote')}</p>
        {update.error && <Alert tone="critical">{update.error.message}</Alert>}
      </div>
    </div>
  )
}
