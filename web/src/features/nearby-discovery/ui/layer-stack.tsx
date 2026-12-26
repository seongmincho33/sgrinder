import type { ReactNode } from 'react'
import type { DiscoveredService } from '@/shared/api'
import { serverText, tx, type MessageKey } from '@/shared/i18n'
import { Term } from '@/shared/ui'
import { serviceName } from '../model/map'

const REACH = { network: 'nearbyMap.reachNetwork', local_only: 'nearbyMap.reachLocal', docker_host: 'nearbyMap.reachDockerHost', docker: 'nearbyMap.reachDocker' } as const

interface Layer {
  id: string
  name: ReactNode
  /** The everyday picture */
  picture: MessageKey
  found: ReactNode
  /** The scan got this far */
  reached: boolean
}

/** The network layers one request passes, filled in with what the scan saw at each */
export function LayerStack({ svc }: { svc: DiscoveredService }) {
  const web = !!svc.base_url
  // Nothing was sent to ports of databases and the like
  const asked = web || !!svc.error
  const silent = tx(asked ? 'nearbyMap.notHttp' : 'nearbyMap.notAsked')
  const layers: Layer[] = [
    { id: 'ip', name: <Term id="ip-address" />, picture: 'nearbyMap.pictureIp', found: <><code>{svc.host}</code><span>{tx(REACH[svc.reach])}</span></>, reached: true },
    { id: 'port', name: <Term id="port" />, picture: 'nearbyMap.picturePort', found: <><code>{svc.port}</code><span>{tx('nearbyMap.portOpen')}</span></>, reached: true },
    { id: 'tls', name: <Term id="tls" />, picture: 'nearbyMap.pictureTls', found: web ? tx(svc.scheme === 'https' ? 'nearbyMap.encrypted' : 'nearbyMap.notEncrypted') : silent, reached: web },
    {
      id: 'http',
      name: 'HTTP',
      picture: 'nearbyMap.pictureHttp',
      found: web ? tx('nearbyMap.answered', { status: svc.status ?? '-', ms: svc.latency_ms ?? '-' }) : silent,
      reached: web,
    },
    { id: 'app', name: tx('nearbyMap.layerApp'), picture: 'nearbyMap.pictureApp', found: web ? (serviceName(svc) ?? tx('nearbyMap.noName')) : serverText(svc.recommendation.kind), reached: web },
  ]
  return (
    <div className="layers" data-ui="nearby-layers">
      <h3>{tx('nearbyMap.layersTitle')}</h3>
      <p>{tx('nearbyMap.layersIntro')}</p>
      <ol>
        {layers.map((l) => (
          <li key={l.id} className={l.reached ? undefined : 'layers__off'}>
            <div className="layers__name">
              <strong>{l.name}</strong>
              <span>{tx(l.picture)}</span>
            </div>
            <div className="layers__found">{l.found}</div>
          </li>
        ))}
      </ol>
    </div>
  )
}
