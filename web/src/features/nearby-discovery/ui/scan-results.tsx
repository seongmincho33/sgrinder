import { HINT_TEXT } from '@/entities/security'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { discoveryApi, type DiscoveryOverview, type Scan } from '@/shared/api'
import { languageCode, serverText, tx } from '@/shared/i18n'
import { Alert, Button, Card } from '@/shared/ui'
import { doorKey, isContainerRange, zones } from '../model/map'
import { useScan } from '../model/queries'
import { scanLabel } from '../model/scan-label'
import { viewpointOf } from '../model/viewpoint'
import { DeviceDetail } from './device-detail'
import { NetworkMap } from './network-map'
import { ServerDetail } from './server-detail'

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

/** Everything worth checking on one line each. Picking one opens the server */
function CheckSummary({ scan, onSelect }: { scan: Scan; onSelect(key: string): void }) {
  const found = scan.services.flatMap((s) => s.hints.filter((h) => h.level === 'check').map((h) => ({ s, h })))
  if (!found.length) return scan.status === 'done' && scan.services.length && !scan.services.some((s) => s.hints.length) ? <p className="discovery__hint">{tx('nearbyMap.hintsNone')}</p> : null
  return (
    <Alert tone="warning">
      <strong>{tx('nearbyMap.checkSummary', { n: found.length })}</strong>
      <ul className="hints__summary">
        {found.map(({ s, h }) => (
          <li key={doorKey(s) + h.id}>
            <button type="button" onClick={() => onSelect(doorKey(s))}>{tx(HINT_TEXT[h.id].title)} · <code>{doorKey(s)}</code></button>
          </li>
        ))}
      </ul>
    </Alert>
  )
}

export function ScanResults({ id, agents, flawsDate, onAsk }: { id: string; agents: DiscoveryOverview['agents']; flawsDate: string; onAsk(text: string): void }) {
  const scan = useScan(id)
  const [selected, setSelected] = useState<string | null>(null)
  const detail = useRef<HTMLDivElement>(null)
  const cancel = useMutation({ mutationFn: () => discoveryApi.cancel(id), onSuccess: () => void scan.refetch() })
  useEffect(() => {
    if (selected) detail.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [selected])
  if (scan.isPending) return <Card title={tx('nearbyDiscovery.scanResults')}>{tx('common.loading')}</Card>
  if (scan.isError) return <Alert tone="critical">{scan.error.message}</Alert>
  const s = scan.data
  const http = s.services.filter((x) => x.base_url)
  const other = s.services.length - http.length
  const svc = s.services.find((x) => doorKey(x) === selected)
  const z = zones(s)
  const quiet = [...z.network, ...z.docker].find((h) => h.device && h.ip === selected)
  const agent = agents.find((a) => a.id === s.agent_id)
  const networks = agent?.networks ?? []
  return (
    <>
      <Card
        title={tx('nearbyDiscovery.scanResults2', { cidr: scanLabel(s) })}
        sub={tx('nearbyDiscovery.httpServers', { status: STATUS[s.status] ?? s.status, time: new Date(s.started_at_unix_ms).toLocaleString(languageCode()), n: http.length, other: other ? tx('nearbyDiscovery.nonHttpPorts', { n: other }) : '' })}
        actions={
          s.status === 'running' ? (
            <Button size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate()}>{tx('nearbyDiscovery.stop')}</Button>
          ) : s.services.length ? (
            <Button size="sm" onClick={() => onAsk(tx('nearbyMap.askMap'))}>{tx('nearbyMap.explainMap')}</Button>
          ) : undefined
        }
      >
        <div className="discovery__results">
          {s.status === 'running' && <Progress s={s} />}
          {s.error && <Alert tone="critical">{serverText(s.error)}</Alert>}
          <NetworkMap scan={s} agentName={agent?.name ?? s.agent_id} fromDocker={!!agent && viewpointOf(agent) === 'docker'} containerRange={isContainerRange(s.cidr, networks)} selected={selected} onSelect={setSelected} />
          <CheckSummary scan={s} onSelect={setSelected} />
        </div>
      </Card>
      <div ref={detail} className="discovery__chosen">
        {svc && <ServerDetail key={doorKey(svc)} svc={svc} flawsDate={flawsDate} onAsk={onAsk} />}
        {quiet && <DeviceDetail key={quiet.ip} host={quiet} ports={s.ports} />}
      </div>
    </>
  )
}
