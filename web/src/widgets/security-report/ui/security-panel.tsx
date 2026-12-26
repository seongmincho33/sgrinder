import { useState } from 'react'
import type { SecurityCheck, SecuritySite } from '@/shared/api'
import { FlawReportCard, HintItem, useCheckSecurity, useSecurity } from '@/entities/security'
import { askAssistant } from '@/features/assistant-chat'
import { serverText, tx } from '@/shared/i18n'
import { fmtDateTime } from '@/shared/lib'
import { Alert, Button, Card, Checkbox, Empty } from '@/shared/ui'
import { countFindings, PARTS, partState } from '../model/parts'

const PLACE = { private: 'security.placePrivate', same_computer: 'security.placeSame', docker: 'security.placeDocker', public: 'security.placePublic' } as const

/** Security check of the servers a finished test was aimed at: start it, and read the result */
export function SecurityPanel({ testId }: { testId: string }) {
  const q = useSecurity(testId)
  if (!q.data) return q.error ? <Alert tone="critical">{q.error.message}</Alert> : <Empty>{tx('common.loading')}</Empty>
  const { check, targets } = q.data
  return (
    <div className="security" data-ui="security-check">
      {check?.status === 'running' ? (
        <Card title={tx('security.title')}>
          <p className="security__running" role="status">{tx('security.running')}</p>
        </Card>
      ) : check?.status === 'done' ? (
        <Result check={check} onAsk={(text) => askAssistant({ testId, text })} />
      ) : (
        check?.error && <Alert tone="warning">{tx('security.failed', { reason: serverText(check.error) })}</Alert>
      )}
      {check?.status !== 'running' && <StartCard testId={testId} targets={targets} again={check?.status === 'done'} />}
    </div>
  )
}

function StartCard({ testId, targets, again }: { testId: string; targets: string[]; again: boolean }) {
  const [confirmed, setConfirmed] = useState(false)
  const start = useCheckSecurity(testId)
  return (
    <Card title={tx(again ? 'security.again' : 'security.title')} sub={again ? undefined : tx('security.intro')}>
      {targets.length ? (
        <div className="security__start">
          <div>
            <span className="field__label">{tx('security.targets')}</span>
            <ul className="security__targets">{targets.map((t) => <li key={t}><code>{t}</code></li>)}</ul>
          </div>
          {/* Without data-ui on purpose: only a person may confirm this, not the AI assistant */}
          <Checkbox label={tx('security.confirm')} checked={confirmed} onChange={setConfirmed} />
          <p className="card__sub">{tx('security.looksOnly')}</p>
          <Button variant={again ? undefined : 'primary'} data-ui="security-start" disabled={!confirmed || start.isPending} onClick={() => start.mutate()}>{tx('security.start')}</Button>
          {start.error && <Alert tone="critical">{serverText(start.error.message)}</Alert>}
        </div>
      ) : (
        <p className="card__sub">{tx('security.noTargets')}</p>
      )}
    </Card>
  )
}

function Result({ check, onAsk }: { check: SecurityCheck; onAsk(text: string): void }) {
  const n = countFindings(check)
  return (
    <Card
      title={n ? tx('security.found', { n }) : tx('security.title')}
      sub={tx('security.checkedAt', { time: fmtDateTime(check.finished_at_unix_ms ?? check.started_at_unix_ms), agent: check.agent ?? '-' })}
    >
      <div className="security">
        {check.sites.map((s) => <Site key={s.origin} s={s} onAsk={onAsk} />)}
        <p className="card__sub">{tx('security.notSafe')}</p>
      </div>
    </Card>
  )
}

function Site({ s, onAsk }: { s: SecuritySite; onAsk(text: string): void }) {
  return (
    <section className="security__site">
      <h3>
        <code>{s.origin}</code>
        {s.place && <span className="card__sub">{s.address} · {tx(PLACE[s.place])}</span>}
      </h3>
      {s.error ? (
        <Alert tone="warning">{serverText(s.error)}</Alert>
      ) : (
        <>
          <ul className="security__parts">
            {PARTS.map(([part, label]) => {
              const p = partState(s, part)
              return (
                <li key={part} className={`security__part security__part--${p.state}`}>
                  <span>{tx(label)}</span>
                  <strong>{p.state === 'skipped' ? tx('security.partSkipped') : p.state === 'none' ? tx('security.partNone') : tx('security.partFound', { n: p.n })}</strong>
                  {p.state === 'skipped' && <small>{tx(p.why)}</small>}
                </li>
              )
            })}
          </ul>
          {s.findings.length > 0 && (
            <div className="hints">
              <ul>{s.findings.map((h) => <HintItem key={h.id} hint={h} url={s.origin} onAsk={onAsk} />)}</ul>
            </div>
          )}
          {s.flaws.some((r) => r.total > 0) && (
            <div className="flaws">
              {s.flaws.filter((r) => r.total > 0).map((r) => <FlawReportCard key={r.name} r={r} />)}
              <p>{tx('nearbyMap.flawMaybe')}</p>
            </div>
          )}
        </>
      )}
    </section>
  )
}
