import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { SecurityBadge, useDeleteSecurity, useSecurityCheck } from '@/entities/security'
import { SecurityResultCard } from '@/widgets/security-check'
import type { SecurityCheck } from '@/shared/api'
import { serverText, tx } from '@/shared/i18n'
import { Alert, Button, Empty } from '@/shared/ui'

/** One security check */
export function SecurityCheckPage() {
  const { id = '' } = useParams()
  const { data: c, error } = useSecurityCheck(id)
  const crumb = <div className="page__crumb"><Link to="/security">{tx('security.title')}</Link></div>
  if (!c)
    return (
      <main className="page">
        {crumb}
        {error ? <Alert tone="critical">{serverText(error.message)}</Alert> : <Empty>{tx('common.loading')}</Empty>}
      </main>
    )
  const again = new URLSearchParams({ address: c.site.origin + (c.site.path ?? ''), ...(c.ip && { ip: c.ip }) })
  return (
    <main className="page">
      <div className="page__head">
        <div style={{ minWidth: 0 }}>
          {crumb}
          <h1 className="security__name">{c.site.origin} <SecurityBadge status={c.status} /></h1>
        </div>
        {c.status !== 'running' && (
          <div className="page__actions">
            <DeleteButton check={c} />
            <Link data-ui="security-again" to={`/security?${again}`} className="btn">{tx('security.again')}</Link>
          </div>
        )}
      </div>
      <SecurityResultCard check={c} />
    </main>
  )
}

/** Takes two presses */
function DeleteButton({ check }: { check: SecurityCheck }) {
  const nav = useNavigate()
  const del = useDeleteSecurity()
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  return (
    <>
      {del.error && <Alert tone="critical">{serverText(del.error.message)}</Alert>}
      <Button
        variant={armed ? 'danger' : 'ghost'}
        disabled={del.isPending}
        onClick={() => (armed ? del.mutate(check.id, { onSuccess: () => nav('/security') }) : setArmed(true))}
      >
        {armed ? tx('security.reallyDelete') : tx('common.delete')}
      </Button>
    </>
  )
}
