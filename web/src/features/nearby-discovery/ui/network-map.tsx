import type { DiscoveredService, KnownNeighbors, Scan } from '@/shared/api'
import { tr, tx } from '@/shared/i18n'
import { Term } from '@/shared/ui'
import { DOOR_STATES, STATE_TEXT, doorAnswers, doorKey, doorKind, looksIsolated, serviceName, verdict, zones, type HostNode } from '../model/map'
import { DoorGlyph, DoorStrip } from './door-strip'
import { MapIcon } from './map-icon'

const ROLE = { this: 'nearbyMap.thisComputer', router: 'nearbyMap.maybeRouter', gateway: 'nearbyMap.dockerGateway', quiet: 'nearbyMap.quietDevice', container: 'nearbyMap.container', other: 'nearbyMap.otherComputer' } as const
const VERDICT = { closed: 'nearbyMap.verdictClosed', partly: 'nearbyMap.verdictPartly', silent: 'nearbyMap.verdictSilent', rejected: 'nearbyMap.verdictRejected' } as const
const KIND = { web: 'nearbyMap.doorWeb', database: 'nearbyMap.doorDatabase', other: 'nearbyMap.doorOther' } as const

interface Props {
  scan: Scan
  /** The computer the map is seen from */
  agentName: string
  /** That computer is a container */
  fromDocker: boolean
  /** The scanned range is Docker's inner network */
  containerRange: boolean
  selected: string | null
  onSelect(key: string): void
}

/** Where the servers are: internet → router → network → computer → port */
export function NetworkMap({ scan, agentName, fromDocker, containerRange, selected, onSelect }: Props) {
  const z = zones(scan)
  const running = scan.status === 'running'
  const host = (h: HostNode) => <Host key={h.ip || 'self'} host={h} fromDocker={fromDocker} ports={scan.ports} selected={selected} onSelect={onSelect} />
  const routers = z.network.filter((h) => h.role === 'router')
  // One likely router: show it at the gate itself instead of a second time inside
  const gate = routers.length === 1 ? routers[0] : null
  const others = z.network.filter((h) => h !== gate)
  const lan = scan.cidr && !containerRange ? scan.cidr : ''
  const behindWall = (h: HostNode) => ['silent', 'rejected'].includes(verdict(doorAnswers(h, scan.ports)) ?? '')
  const blocked = others.filter(behindWall)
  const seen = others.filter((h) => !behindWall(h))
  return (
    <div className="netmap" data-ui="nearby-map">
      <div className="netmap__view">
        <h3>{tx(fromDocker ? 'nearbyMap.viewTitleDocker' : 'nearbyMap.viewTitle', { name: agentName })}</h3>
        <p>{tx('nearbyMap.viewNote')}</p>
      </div>
      <Internet />
      <div className="netmap__wire" aria-hidden />
      {gate ? (
        <div className="netmap__gate">{host(gate)}</div>
      ) : (
        <Router />
      )}
      <div className="netmap__wire" aria-hidden />
      <section className="netmap__zone">
        <h3>{tx('nearbyMap.yourNetwork')} {lan && <Term id="cidr">{lan}</Term>}</h3>
        {z.self && <div className="netmap__me">{host(z.self)}</div>}
        {seen.length > 0 && (
          <Band icon="eye" title={tx('nearbyMap.bandSeen')}>{seen.map(host)}</Band>
        )}
        {blocked.length > 0 && (
          <Band icon="wall" title={tx('nearbyMap.bandBlocked')}>{blocked.map(host)}</Band>
        )}
        <div className="netmap__notes">
          {!lan && <p className="netmap__empty">{tx('nearbyMap.othersNotLooked')}</p>}
          {lan && !scan.presence && !others.length && !running && <p className="netmap__empty">{tx('nearbyMap.noOthers')}</p>}
        </div>
        {lan && <CantTell scan={scan} />}
        {(fromDocker || containerRange || z.docker.length > 0) && (
          <section className="netmap__zone netmap__zone--inner">
            <h3>{tx('nearbyMap.dockerNetwork')} {containerRange && <Term id="cidr">{scan.cidr}</Term>}</h3>
            {fromDocker && <p className="netmap__empty"><EyeIcon /> {tx('nearbyMap.scanStartsHere')}</p>}
            <div className="netmap__hosts">
              {z.docker.map(host)}
              {containerRange && !scan.presence && !z.docker.length && !running && <p className="netmap__empty">{tx('nearbyMap.noOthers')}</p>}
            </div>
            {containerRange && <CantTell scan={scan} />}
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
      {scan.presence && (
        <div className="netmap__legend">
          <span>{tx('nearbyMap.howToRead')}</span>
          {DOOR_STATES.map((s) => <span key={s} className="netmap__key"><DoorGlyph state={s} />{tx(STATE_TEXT[s])}</span>)}
        </div>
      )}
    </div>
  )
}

const Internet = () => (
  <div className="netmap__edge">
    <MapIcon kind="internet" />
    <div>
      <strong>{tx('nearbyMap.internet')}</strong>
      <span>{tx('nearbyMap.internetNote')}</span>
    </div>
  </div>
)

const Router = () => (
  <div className="netmap__edge">
    <MapIcon kind="router" />
    <div>
      <strong>{tx('nearbyMap.router')}</strong>
      <span>{tx('nearbyMap.routerNote')}</span>
    </div>
  </div>
)

/** More devices than this are only counted, not drawn */
const DRAWN = 40

/** The same map after only counting: devices that exist, and nothing else known about them */
export function CountMap({ agentName, known }: { agentName: string; known: Extract<KnownNeighbors, { result: 'counted' }> }) {
  return (
    <div className="netmap" data-ui="nearby-count-map">
      <div className="netmap__view"><h3>{tx('nearbyMap.viewTitle', { name: agentName })}</h3></div>
      <Internet />
      <div className="netmap__wire" aria-hidden />
      <Router />
      <div className="netmap__wire" aria-hidden />
      <section className="netmap__zone">
        <h3>{tx('nearbyMap.yourNetwork')}</h3>
        <article className="netmap__host netmap__host--this netmap__me">
          <header>
            <MapIcon kind="this" />
            <div><strong>{tx('nearbyMap.thisComputer')}</strong><span><EyeIcon /> {tx('nearbyMap.scanStartsHere')}</span></div>
          </header>
        </article>
        {known.devices > 0 && (
          <Band icon="eye" title={tx('nearbyMap.bandCounted', { n: known.devices })}>
            <div className="netmap__crowd" aria-hidden>
              {Array.from({ length: Math.min(known.devices, DRAWN) }, (_, i) => <span key={i}>?</span>)}
            </div>
          </Band>
        )}
        <div className="netmap__fog"><p>{tx('nearbyMap.quietFew')}</p></div>
      </section>
    </div>
  )
}

const Warn = () => <span className="netmap__warn" aria-hidden>!</span>

/** One kind of view from this computer, joined to it by a line of sight that ends at a wall or not */
function Band({ icon, title, children }: { icon: 'eye' | 'wall'; title: string; children: React.ReactNode }) {
  return (
    <section className={`netmap__band netmap__band--${icon}`}>
      <h4>{icon === 'eye' ? <EyeIcon /> : <DoorGlyph state="silent" />}{title}</h4>
      <div className="netmap__hosts">{children}</div>
    </section>
  )
}

export const EyeIcon = ({ closed }: { closed?: boolean }) => (
  <svg className="netmap__eye" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {closed ? <path d="M1.5 6.5c3.5 4.5 9.5 4.5 13 0M3.5 9.5L2.3 11M8 10.2V12M12.5 9.5l1.2 1.5" /> : <><path d="M1.5 8c3.5-5 9.5-5 13 0-3.5 5-9.5 5-13 0z" /><circle cx="8" cy="8" r="1.8" /></>}
  </svg>
)

/** The part of the network that stays in the fog: "can't tell" is not "nothing there" */
function CantTell({ scan }: { scan: Scan }) {
  const p = scan.presence
  if (!p || (!p.unknown && !p.unreliable)) return null
  return (
    <div className="netmap__fog" data-ui="nearby-unknown">
      {p.unknown > 0 && (
        <>
          <strong><EyeIcon closed /> {tx('nearbyMap.cantTell', { n: p.unknown })}</strong>
          <p>{tx('nearbyMap.cantTellWhy')}</p>
          {p.unreachable > 0 && <p><DoorGlyph state="rejected" /> {tx('nearbyMap.cantTellRouter', { n: p.unreachable })}</p>}
          {!p.on_link && <p><DoorGlyph state="silent" /> {tx('nearbyMap.cantTellFar')}</p>}
          {looksIsolated(scan) && <p><DoorGlyph state="silent" /> {tx('nearbyMap.cantTellIsolated')}</p>}
        </>
      )}
      {p.unreliable && <p><DoorGlyph state="rejected" /> {tx('nearbyMap.refusalsIgnored')}</p>}
    </div>
  )
}

function Host({ host, fromDocker, ports, selected, onSelect }: { host: HostNode; fromDocker: boolean; ports: number[]; selected: string | null; onSelect(key: string): void }) {
  const answers = doorAnswers(host, ports)
  const looks = verdict(answers)
  return (
    <article className={`netmap__host${host.role === 'this' ? ' netmap__host--this' : host.doors.length ? '' : ' netmap__host--quiet'}`}>
      <header>
        <MapIcon kind={host.role === 'quiet' ? 'other' : host.role === 'gateway' ? 'router' : host.role} />
        <div>
          <strong>{tx(host.role === 'this' && fromDocker ? 'nearbyMap.dockerHost' : ROLE[host.role])}</strong>
          <span>{host.role === 'this' && !fromDocker ? <><EyeIcon /> {tx('nearbyMap.scanStartsHere')}</> : <code>{host.ip}</code>}</span>
        </div>
      </header>
      {host.doors.length > 0 && (
        <ul>
          {host.doors.map((d) => (
            <li key={doorKey(d)}>
              <Door svc={d} pressed={selected === doorKey(d)} onSelect={onSelect} />
            </li>
          ))}
        </ul>
      )}
      {looks && <p>{tx(VERDICT[looks])}</p>}
      {answers.length > 0 && (
        <button type="button" className="netmap__answers" data-ui={`nearby-${host.ip}`} data-ui-press aria-pressed={selected === host.ip} onClick={() => onSelect(host.ip)}>
          <DoorStrip answers={answers} />
          <span className="netmap__more">{tx('nearbyMap.seeDoors')}</span>
        </button>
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
