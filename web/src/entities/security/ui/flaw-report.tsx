import type { FlawReport, FlawSeverity } from '@/shared/api'
import { tx } from '@/shared/i18n'

const SEVERITY = { critical: 'nearbyMap.sevCritical', high: 'nearbyMap.sevHigh', medium: 'nearbyMap.sevMedium', low: 'nearbyMap.sevLow' } as const

const Severity = ({ level }: { level: FlawSeverity }) => <span className={`flaws__sev flaws__sev--${level}`}>{tx(SEVERITY[level])}</span>

/** What public lists say about one program that told its version. A reason to check, never proof */
export function FlawReportCard({ r }: { r: FlawReport }) {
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
