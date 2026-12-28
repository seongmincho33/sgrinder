import { useMutation } from '@tanstack/react-query'
import { Fragment, useState } from 'react'
import { useNavigate } from 'react-router'
import { api, discoveryApi, type DiscoveredService, type Scan } from '@/shared/api'
import { languageCode, serverText, tr, tx } from '@/shared/i18n'
import { Alert, Button, Card, Empty, Term } from '@/shared/ui'
import { useScan } from '../model/queries'
import { scanLabel } from '../model/scan-label'

const STATUS: Record<string, string> = { running: tx('nearbyDiscovery.scanning'), done: tx('nearbyDiscovery.done'), failed: tx('common.failed'), cancelled: tx('nearbyDiscovery.canceled') }

function Progress({ s }: { s: Scan }) {
  const pct = s.total ? Math.min(100, Math.round((s.done / s.total) * 100)) : 0
  const label = s.phase === 'http' ? tx('nearbyDiscovery.readingResponsesFromOpenPorts', { n: s.total }) : tx('nearbyDiscovery.checkingPortsOpen', { n: s.open })
  return (
    <div className="discovery__progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="discovery__bar"><span style={{ width: `${pct}%` }} /></div>
      <span>
        {label} · {s.done}/{s.total}
      </span>
    </div>
  )
}

function ServiceDetail({ svc }: { svc: DiscoveredService }) {
  const nav = useNavigate()
  const r = svc.recommendation
  const make = useMutation({
    mutationFn: async () => {
      await api.saveScript(r.script_path, r.script!, tx('nearbyDiscovery.suggestedByNearbyServerScan', { url: svc.base_url }))
      return r.script_path
    },
    onSuccess: (path) => nav(`/tests/new?script=${encodeURIComponent(path)}`),
  })
  return (
    <div className="discovery__detail">
      <p>{serverText(r.reason)}</p>
      {svc.openapi && (
        <details>
          <summary>{tr('nearbyDiscovery.documentEndpoints', { term: <Term id="openapi">OpenAPI</Term>, source: svc.openapi.source, title: svc.openapi.title ?? tx('nearbyDiscovery.untitled'), n: svc.openapi.total_endpoints })}</summary>
          <ul className="discovery__endpoints">
            {svc.openapi.endpoints.slice(0, 60).map((e) => (
              <li key={e.method + e.path}>
                <code>{e.method} {e.path}</code>
                {e.summary && <span> {e.summary}</span>}
                {e.needs_input && <span className="chip chip--tag">{tx('nearbyDiscovery.inputNeeded')}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {r.script ? (
        <>
          <details>
            <summary>{tx('nearbyDiscovery.viewSuggestedScript', { path: r.script_path })}</summary>
            <pre className="discovery__script">{r.script}</pre>
          </details>
          <div className="discovery__actions">
            <Button variant="primary" size="sm" disabled={make.isPending} onClick={() => make.mutate()}>{tx('nearbyDiscovery.createATestWithThis')}</Button>
            <span className="discovery__hint">{tx('nearbyDiscovery.savesTheScriptAndOpens')}</span>
          </div>
          {make.error && <Alert tone="critical">{make.error.message}</Alert>}
        </>
      ) : null}
    </div>
  )
}

export function ScanResults({ id }: { id: string }) {
  const scan = useScan(id)
  const [open, setOpen] = useState<string | null>(null)
  const cancel = useMutation({ mutationFn: () => discoveryApi.cancel(id), onSuccess: () => void scan.refetch() })
  if (scan.isPending) return <Card title={tx('nearbyDiscovery.scanResults')}>{tx('common.loading')}</Card>
  if (scan.isError) return <Alert tone="critical">{scan.error.message}</Alert>
  const s = scan.data
  const http = s.services.filter((x) => x.base_url)
  const other = s.services.length - http.length
  return (
    <Card
      title={tx('nearbyDiscovery.scanResults2', { cidr: scanLabel(s) })}
      sub={tx('nearbyDiscovery.httpServers', { status: STATUS[s.status] ?? s.status, time: new Date(s.started_at_unix_ms).toLocaleString(languageCode()), n: http.length, other: other ? tx('nearbyDiscovery.nonHttpPorts', { n: other }) : '' })}
      actions={
        s.status === 'running' ? (
          <Button size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate()}>{tx('nearbyDiscovery.stop')}</Button>
        ) : undefined
      }
    >
      {s.status === 'running' && <Progress s={s} />}
      {s.error && <Alert tone="critical">{serverText(s.error)}</Alert>}
      {s.services.length === 0 ? (
        <Empty>{s.status === 'running' ? tx('nearbyDiscovery.noServersFoundYet') : tx('nearbyDiscovery.noServersAnsweredTryA')}</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table discovery__table">
            <thead>
              <tr>
                <th>{tx('common.address')}</th>
                <th>{tx('nearbyDiscovery.whatItIs')}</th>
                <th>{tx('nearbyDiscovery.homePage')}</th>
                <th>{tx('nearbyDiscovery.healthCheck')}</th>
                <th>{tx('nearbyDiscovery.suggestion')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {s.services.map((svc) => {
                const key = `${svc.host}:${svc.port}`
                const r = svc.recommendation
                return (
                  <Fragment key={key}>
                    <tr>
                      <td className="mono">
                        {svc.base_url || key}
                        {(svc.this_computer || svc.is_self) && <span className="chip chip--tag">{tx('nearbyDiscovery.thisComputer')}</span>}
                      </td>
                      <td>
                        {svc.openapi?.title ?? svc.title ?? svc.server ?? '-'}
                        {svc.server && (svc.openapi?.title || svc.title) && <div className="discovery__sub">{svc.server}</div>}
                      </td>
                      <td>{svc.status ?? (svc.error ? tx('common.noResponse') : '-')}{svc.latency_ms != null && <span className="discovery__sub"> · {svc.latency_ms}ms</span>}</td>
                      <td className="mono">{svc.health.map((h) => h.path).join(' ') || '-'}</td>
                      <td>
                        <span className="chip">{serverText(r.kind)}</span>
                      </td>
                      <td>
                        {svc.base_url && (
                          <Button data-ui={`nearby-${svc.host}-${svc.port}`} data-ui-press size="sm" variant="ghost" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
                            {open === key ? tx('nearbyDiscovery.collapse') : tx('common.details')}
                          </Button>
                        )}
                      </td>
                    </tr>
                    {open === key && (
                      <tr className="discovery__detail-row">
                        <td colSpan={6}>
                          <ServiceDetail svc={svc} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="discovery__hint">{tx('nearbyDiscovery.onlyTestServersYouHave')}</p>
    </Card>
  )
}
