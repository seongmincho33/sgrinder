import type { DiscoveredService, FlawReport, FlawSeverity } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { Alert, Button } from '@/shared/ui'
import { daysOld, STALE_DAYS } from '../model/flaws'
import { useUpdateFlaws } from '../model/queries'

const SEVERITY = { critical: 'nearbyMap.sevCritical', high: 'nearbyMap.sevHigh', medium: 'nearbyMap.sevMedium', low: 'nearbyMap.sevLow' } as const

const Severity = ({ level }: { level: FlawSeverity }) => <span className={`flaws__sev flaws__sev--${level}`}>{tx(SEVERITY[level])}</span>

function Report({ r }: { r: FlawReport }) {
  if (!r.total) return <p>{tx('nearbyMap.flawNone', { name: r.name, version: r.version })}</p>
  return (
    <section className="flaws__report">
      <strong>{tx('nearbyMap.flawCount', { name: r.name, version: r.version, n: r.total })}</strong>
      {r.exploited > 0 && <p className="flaws__attacked">{tx('nearbyMap.flawExploited', { n: r.exploited })}</p>}
      {r.fixed_in && (
        <div className="flaws__way">
          <div className="flaws__step flaws__step--now"><span>{tx('nearbyMap.flawNow')}</span><strong>{r.version}</strong></div>
          <i aria-hidden />
          <div className="flaws__step"><span>{tx('nearbyMap.flawFixed')}</span><strong>{r.fixed_in}</strong></div>
        </div>
      )}
      {r.distro && <p>{tx('nearbyMap.flawDistro', { distro: r.distro })}</p>}
      <details>
        <summary>{tx('nearbyMap.flawMost')}</summary>
        <ul>
          {r.flaws.map((f) => (
            <li key={f.id}>
              <Severity level={f.severity} />{' '}
              <a href={`https://www.cve.org/CVERecord?id=${encodeURIComponent(f.id)}`} target="_blank" rel="noreferrer">{f.id}</a>
              {f.exploited && <span className="chip chip--tag">{tx('nearbyMap.flawAttacked')}</span>}
              <span lang="en">{f.summary}</span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}

/** What public lists say about the versions this server told. Reasons to check, never proof */
export function FlawList({ svc, date }: { svc: DiscoveredService; date: string }) {
  const update = useUpdateFlaws()
  const old = daysOld(date)
  return (
    <div className="flaws" data-ui="nearby-flaws">
      <h3>{tx('nearbyMap.flawTitle')}</h3>
      {svc.flaws.length ? svc.flaws.map((r) => <Report key={r.name} r={r} />) : <p>{tx('nearbyMap.flawUnknown')}</p>}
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
