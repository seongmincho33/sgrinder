import { FlawReportCard, HintItem } from '@/entities/security'
import { askAssistant } from '@/features/assistant-chat'
import type { SecurityCheck, SecurityHint } from '@/shared/api'
import { serverText, tx } from '@/shared/i18n'
import { fmtDateTime } from '@/shared/lib'
import { Alert, Card } from '@/shared/ui'
import { countText, PARTS, partState } from '../model/parts'

const PLACE = { private: 'security.placePrivate', same_computer: 'security.placeSame', docker: 'security.placeDocker', public: 'security.placePublic' } as const

/** What one check found, or how it is going */
export function SecurityResultCard({ check: c }: { check: SecurityCheck }) {
  if (c.status === 'running')
    return <Card><p className="security__running" role="status">{tx('security.running')}</p></Card>
  const r = c.result
  if (!r)
    return (
      <Card title={tx('security.failedTitle')} sub={tx('security.checkedAt', { time: fmtDateTime(c.finished_at_unix_ms ?? c.started_at_unix_ms), agent: c.agent })}>
        <Alert tone="warning">{serverText(c.error ?? '')}</Alert>
      </Card>
    )
  const items = (level: SecurityHint['level']) => r.findings.filter((h) => h.level === level)
  const [check, note] = [items('check'), items('note')]
  const list = (hints: SecurityHint[]) => (
    <div className="hints">
      <ul>{hints.map((h) => <HintItem key={h.id} hint={h} url={c.site.origin} onAsk={(text) => askAssistant({ text })} />)}</ul>
    </div>
  )
  const flaws = r.flaws.filter((f) => f.total > 0)
  return (
    <Card
      title={countText(check.length, note.length) || tx('security.none')}
      sub={<>{tx('security.checkedAt', { time: fmtDateTime(c.finished_at_unix_ms ?? c.started_at_unix_ms), agent: c.agent })} · {r.address} ({tx(PLACE[r.place])})</>}
      data-ui="security-check"
    >
      <div className="security">
        <ul className="security__parts">
          {PARTS.map(([part, label]) => {
            const p = partState(r, part)
            return (
              <li key={part} className={`security__part security__part--${p.state}`}>
                <span>{tx(label)}</span>
                <strong>{p.state === 'skipped' ? tx('security.partSkipped') : p.state === 'none' ? tx('security.partNone') : tx('security.partFound', { n: p.n })}</strong>
                {p.state === 'skipped' && <small>{tx(p.why)}</small>}
              </li>
            )
          })}
        </ul>
        {check.length > 0 && list(check)}
        {flaws.length > 0 && (
          <div className="flaws">
            {flaws.map((f) => <FlawReportCard key={f.name} r={f} />)}
            <p>{tx('nearbyMap.flawMaybe')}</p>
          </div>
        )}
        {/* What matters comes first. The rest is folded only when there is something above it */}
        {note.length > 0 && (
          <details className="advanced" open={!check.length || undefined}>
            <summary>{tx('security.toKnow', { n: note.length })}</summary>
            {list(note)}
          </details>
        )}
        <p className="card__sub">{tx('security.notSafe')}</p>
      </div>
    </Card>
  )
}
