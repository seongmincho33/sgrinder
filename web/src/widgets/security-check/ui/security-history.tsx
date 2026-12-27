import { Link } from 'react-router'
import { SecurityBadge, useSecurityChecks } from '@/entities/security'
import type { SecuritySummary } from '@/shared/api'
import { serverText, tx } from '@/shared/i18n'
import { fmtDateTime } from '@/shared/lib'
import { Alert, Card } from '@/shared/ui'
import { ABOUT, countText } from '../model/parts'

/** Past checks. Before the first one, what a check looks at */
export function SecurityHistory() {
  const { data, error } = useSecurityChecks()
  if (error) return <Alert tone="critical">{serverText(error.message)}</Alert>
  if (!data) return null
  if (!data.length)
    return (
      <Card title={tx('security.whatTitle')}>
        <dl className="security__about">
          {ABOUT.map(([part, about]) => (
            <div key={part}>
              <dt>{tx(part)}</dt>
              <dd>{tx(about)}</dd>
            </div>
          ))}
        </dl>
      </Card>
    )
  return (
    <Card title={tx('security.history')} data-ui="security-history">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{tx('common.status')}</th>
              <th>{tx('security.server')}</th>
              <th>{tx('security.result')}</th>
              <th>{tx('testTable.start')}</th>
              <th>{tx('common.agent')}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((c) => (
              <tr key={c.id}>
                <td><SecurityBadge status={c.status} /></td>
                <td><Link data-ui={`security:${c.id}`} to={`/security/${c.id}`}>{c.origin}</Link></td>
                <td style={{ whiteSpace: 'normal' }}>{outcome(c)}</td>
                <td>{fmtDateTime(c.started_at_unix_ms)}</td>
                <td>{c.agent}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

function outcome(c: SecuritySummary) {
  if (c.status === 'running') return '-'
  if (c.status === 'failed') return <span className="card__sub">{serverText(c.error ?? '')}</span>
  return countText(c.to_check, c.found - c.to_check) || tx('security.partNone')
}
