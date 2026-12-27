import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useConnectionCheck, useDeleteConnection, useStopConnection } from '@/entities/connection'
import { ConnectionResult } from '@/widgets/connection-check'
import { serverText, tx } from '@/shared/i18n'
import { Alert, Button, Empty } from '@/shared/ui'

/** One connection check */
export function ConnectionCheckPage() {
  const { id = '' } = useParams()
  const { data: c, error } = useConnectionCheck(id)
  const stop = useStopConnection()
  const crumb = <div className="page__crumb"><Link to="/connection">{tx('conn.title')}</Link></div>
  if (!c)
    return (
      <main className="page">
        {crumb}
        {error ? <Alert tone="critical">{serverText(error.message)}</Alert> : <Empty>{tx('common.loading')}</Empty>}
      </main>
    )
  const again = new URLSearchParams({ address: c.url, tries: String(c.tries), ...(c.ip && { ip: c.ip }), ...(c.expect && { expect: c.expect }) })
  return (
    <main className="page">
      <div className="page__head">
        <div style={{ minWidth: 0 }}>
          {crumb}
          <h1 style={{ overflowWrap: 'anywhere' }}>{c.url}</h1>
        </div>
        <div className="page__actions">
          {c.status === 'running' ? (
            <Button data-ui="connection-stop" disabled={stop.isPending} onClick={() => stop.mutate(c.id)}>{tx('conn.stop')}</Button>
          ) : (
            <>
              <DeleteButton id={c.id} />
              <Link data-ui="connection-again" to={`/connection?${again}`} className="btn">{tx('conn.again')}</Link>
            </>
          )}
        </div>
      </div>
      <ConnectionResult key={c.id} check={c} />
    </main>
  )
}

/** Takes two presses */
function DeleteButton({ id }: { id: string }) {
  const nav = useNavigate()
  const del = useDeleteConnection()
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
        onClick={() => (armed ? del.mutate(id, { onSuccess: () => nav('/connection') }) : setArmed(true))}
      >
        {armed ? tx('conn.reallyDelete') : tx('common.delete')}
      </Button>
    </>
  )
}
