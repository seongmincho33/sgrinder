import { Link } from 'react-router'
import { ConnectionBadge, useConnectionChecks } from '@/entities/connection'
import { serverText, tx } from '@/shared/i18n'
import { fmtDateTime } from '@/shared/lib'
import { Alert, Card } from '@/shared/ui'
import { STEPS } from '../model/words'

/** Past checks. Before the first one, the steps a check goes through */
export function ConnectionHistory() {
  const { data, error } = useConnectionChecks()
  if (error) return <Alert tone="critical">{serverText(error.message)}</Alert>
  if (!data) return null
  if (!data.length)
    return (
      <Card title={tx('conn.whatTitle')}>
        <ol className="conn-about">
          {[...STEPS, { step: 'steady', name: 'conn.stepSteady', about: 'conn.aboutSteady', tech: '' } as const].map((s, i) => (
            <li key={s.step}>
              <span className="conn-about__n" aria-hidden>{i + 1}</span>
              <div>
                <strong>{tx(s.name)}</strong> {s.tech && <span className="conn-tech">{s.tech}</span>}
                <p>{tx(s.about)}</p>
              </div>
            </li>
          ))}
        </ol>
      </Card>
    )
  return (
    <Card title={tx('conn.history')} data-ui="connection-history">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{tx('conn.address')}</th>
              <th>{tx('security.result')}</th>
              <th>{tx('testTable.start')}</th>
              <th>{tx('conn.seenFrom')}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((c) => (
              <tr key={c.id}>
                <td style={{ minWidth: 160, whiteSpace: 'normal', overflowWrap: 'anywhere' }}><Link data-ui={`connection:${c.id}`} to={`/connection/${c.id}`}>{c.url}</Link></td>
                <td><ConnectionBadge status={c.status} verdict={c.verdict} /></td>
                <td>{fmtDateTime(c.started_at_unix_ms)}</td>
                <td>{c.agents.join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
