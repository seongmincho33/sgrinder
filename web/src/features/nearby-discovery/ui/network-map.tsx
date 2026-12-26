import type { DiscoveredService, Scan } from '@/shared/api'
import { tr, tx } from '@/shared/i18n'
import { Term } from '@/shared/ui'
import { doorKey, doorKind, serviceName, zones, type HostNode } from '../model/map'
import { MapIcon } from './map-icon'

const ROLE = { this: 'nearbyMap.thisComputer', router: 'nearbyMap.maybeRouter', container: 'nearbyMap.container', other: 'nearbyMap.otherComputer' } as const
const KIND = { web: 'nearbyMap.doorWeb', database: 'nearbyMap.doorDatabase', other: 'nearbyMap.doorOther' } as const

interface Props {
  scan: Scan
  /** The scanned range is Docker's inner network */
  containerRange: boolean
  selected: string | null
  onSelect(key: string): void
}

/** Where the servers are: internet → router → network → computer → port */
export function NetworkMap({ scan, containerRange, selected, onSelect }: Props) {
  const z = zones(scan)
  const running = scan.status === 'running'
  const host = (h: HostNode) => <Host key={h.ip || 'self'} host={h} running={running} selected={selected} onSelect={onSelect} />
  const routers = z.network.filter((h) => h.role === 'router')
  // One likely router: show it at the gate itself instead of a second time inside
  const gate = routers.length === 1 ? routers[0] : null
  const others = z.network.filter((h) => h !== gate)
  const lan = scan.cidr && !containerRange ? scan.cidr : ''
  return (
    <div className="netmap" data-ui="nearby-map">
      <div className="netmap__edge">
        <MapIcon kind="internet" />
        <div>
          <strong>{tx('nearbyMap.internet')}</strong>
          <span>{tx('nearbyMap.internetNote')}</span>
        </div>
      </div>
      <div className="netmap__wire" aria-hidden />
      {gate ? (
        <div className="netmap__gate">{host(gate)}</div>
      ) : (
        <div className="netmap__edge">
          <MapIcon kind="router" />
          <div>
            <strong>{tx('nearbyMap.router')}</strong>
            <span>{tx('nearbyMap.routerNote')}</span>
          </div>
        </div>
      )}
      <div className="netmap__wire" aria-hidden />
      <section className="netmap__zone">
        <h3>{tx('nearbyMap.yourNetwork')} {lan && <Term id="cidr">{lan}</Term>}</h3>
        <div className="netmap__hosts">
          {z.self && host(z.self)}
          {others.map(host)}
          {!lan && <p className="netmap__empty">{tx('nearbyMap.othersNotLooked')}</p>}
          {lan && !others.length && !running && <p className="netmap__empty">{tx('nearbyMap.noOthers')}</p>}
        </div>
        {(containerRange || z.docker.length > 0) && (
          <section className="netmap__zone netmap__zone--inner">
            <h3>{tx('nearbyMap.dockerNetwork')} {containerRange && <Term id="cidr">{scan.cidr}</Term>}</h3>
            <div className="netmap__hosts">
              {z.docker.map(host)}
              {!z.docker.length && !running && <p className="netmap__empty">{tx('nearbyMap.noOthers')}</p>}
            </div>
          </section>
        )}
      </section>
      <div className="netmap__legend">
        <span>{tr('nearbyMap.doorsHint', { port: <Term id="port" /> })}</span>
        {(['web', 'database', 'other'] as const).map((k) => (
          <span key={k} className="netmap__key"><i className={`netmap__dot netmap__dot--${k}`} aria-hidden />{tx(KIND[k])}</span>
        ))}
        <span className="netmap__key"><Warn />{tx('nearbyMap.worthChecking')}</span>
      </div>
    </div>
  )
}

const Warn = () => <span className="netmap__warn" aria-hidden>!</span>

function Host({ host, running, selected, onSelect }: { host: HostNode; running: boolean; selected: string | null; onSelect(key: string): void }) {
  return (
    <article className={`netmap__host${host.role === 'this' ? ' netmap__host--this' : ''}`}>
      <header>
        <MapIcon kind={host.role} />
        <div>
          <strong>{tx(ROLE[host.role])}</strong>
          <span>{host.role === 'this' ? tx('nearbyMap.scanStartsHere') : <code>{host.ip}</code>}</span>
        </div>
      </header>
      {host.doors.length ? (
        <ul>
          {host.doors.map((d) => (
            <li key={doorKey(d)}>
              <Door svc={d} pressed={selected === doorKey(d)} onSelect={onSelect} />
            </li>
          ))}
        </ul>
      ) : (
        !running && <p>{tx('nearbyMap.nothingOpen')}</p>
      )}
    </article>
  )
}

function Door({ svc, pressed, onSelect }: { svc: DiscoveredService; pressed: boolean; onSelect(key: string): void }) {
  const kind = doorKind(svc)
  const check = svc.hints.some((h) => h.level === 'check')
  return (
    <button type="button" className="netmap__door" data-ui={`nearby-${svc.host}-${svc.port}`} data-ui-press aria-pressed={pressed} onClick={() => onSelect(doorKey(svc))}>
      <i className={`netmap__dot netmap__dot--${kind}`} aria-hidden />
      <code>:{svc.port}</code>
      <span className="netmap__name">{serviceName(svc) ?? tx(KIND[kind])}</span>
      {check && (
        <span title={tx('nearbyMap.worthChecking')} role="img" aria-label={tx('nearbyMap.worthChecking')}><Warn /></span>
      )}
    </button>
  )
}
