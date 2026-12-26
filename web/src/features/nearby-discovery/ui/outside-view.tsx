import { useMutation } from '@tanstack/react-query'
import { discoveryApi, type DiscoveryAgent } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { Alert, Button, Card } from '@/shared/ui'
import { ownPublicAddress } from '../model/outside'
import { viewpointOf } from '../model/viewpoint'
import { DoorGlyph } from './door-strip'
import { MapIcon } from './map-icon'
import { EyeIcon } from './network-map'

const TALK = [
  ['nearbyMap.sayPublic', 'nearbyMap.sayPublicMeans'],
  ['nearbyMap.sayForward', 'nearbyMap.sayForwardMeans'],
  ['nearbyMap.sayFirewall', 'nearbyMap.sayFirewallMeans'],
  ['nearbyMap.sayInternal', 'nearbyMap.sayInternalMeans'],
  ['nearbyMap.sayChanged', 'nearbyMap.sayChangedMeans'],
] as const

/** The same network as the internet sees it. A drawing of how it usually works: nothing is tried from outside */
export function OutsideView({ agent, devices, onAsk }: {
  agent: DiscoveryAgent
  /** How many other devices were counted. null: not counted */
  devices: number | null
  onAsk(text: string): void
}) {
  const direct = ownPublicAddress(agent.networks)
  const docker = viewpointOf(agent) === 'docker'
  const inside = agent.networks.filter((n) => n.private && n.container === docker).map((n) => n.addr)
  const lookup = useMutation({ mutationFn: () => discoveryApi.publicAddress(agent.id) })
  const address = direct ?? lookup.data?.address
  return (
    <Card title={tx('nearbyMap.outTitle')} sub={tx('nearbyMap.outNote')} data-ui="nearby-outside">
      <div className="netmap">
        <div className="netmap__edge">
          <MapIcon kind="internet" />
          <div>
            <strong>{tx('nearbyMap.internet')}</strong>
            <span><EyeIcon /> {tx('nearbyMap.outEye')}</span>
          </div>
        </div>
        <div className="netmap__wire" aria-hidden />
        <section className="outside__face" data-ui="nearby-public-address">
          <strong>{tx('nearbyMap.publicIp')}</strong>
          <code role="status">{address ?? '?.?.?.?'}</code>
          <p>{tx(direct ? 'nearbyMap.outDirect' : 'nearbyMap.outShared')}</p>
          {!address && (
            <>
              <Button size="sm" data-ui="nearby-public-ask" disabled={lookup.isPending} onClick={() => lookup.mutate()}>{tx('nearbyMap.outAsk')}</Button>
              <p>{tx('nearbyMap.outAskNote', { name: agent.name })}</p>
            </>
          )}
          {lookup.data && <p>{tx('nearbyMap.outFound')}</p>}
          {lookup.error && <Alert tone="warning">{lookup.error.message}</Alert>}
        </section>
        {!direct && (
          <>
            <div className="netmap__wire" aria-hidden />
            <div className="netmap__edge">
              <MapIcon kind="router" />
              <div>
                <strong>{tx('nearbyMap.outNat')}</strong>
                <span>{tx('nearbyMap.outNatNote')}</span>
              </div>
            </div>
          </>
        )}
        {direct && (
          <>
            <div className="netmap__wire" aria-hidden />
            <div className="netmap__edge">
              <MapIcon kind="this" />
              <div><strong>{agent.name}</strong><span>{tx('nearbyMap.publicIp')} <code>{direct}</code></span></div>
            </div>
          </>
        )}
        {(!direct || inside.length > 0) && (
          <>
            <div className="netmap__wire netmap__wire--stop" aria-hidden />
            <section className="netmap__zone outside__hidden">
              <h3><EyeIcon closed /> {tx('nearbyMap.outHidden')}</h3>
              <div className="netmap__hosts">
                {!direct && <Hidden icon={docker ? 'container' : 'this'} name={agent.name} addresses={inside} />}
                <Hidden icon="other" name={devices ? tx('nearbyMap.bandCounted', { n: devices }) : tx('nearbyMap.outOthers')} />
              </div>
            </section>
          </>
        )}
      </div>

      <div className="outside">
        {!direct && (
          <section>
            <h3>{tx('nearbyMap.outWays')}</h3>
            <ul className="knocks">
              <li>
                <Way from="this" fromText={tx('nearbyMap.yourNetwork')} to="internet" toText={tx('nearbyMap.internet')} state="open" />
                <strong>{tx('nearbyMap.outGoing')}</strong>
                <p>{tx('nearbyMap.outGoingMeans')}</p>
              </li>
              <li>
                <Way from="internet" fromText={tx('nearbyMap.internet')} to="this" toText={tx('nearbyMap.yourNetwork')} state="silent" />
                <strong>{tx('nearbyMap.outComing')}</strong>
                <p>{tx('nearbyMap.outComingMeans')}</p>
              </li>
            </ul>
          </section>
        )}
        <section>
          <h3>{tx('nearbyMap.twoQuestions')}</h3>
          <div className="outside__pairs">
            <Pair title={tx('nearbyMap.askWhere')} items={[[tx('nearbyMap.publicIp'), tx('nearbyMap.publicMeans')], [tx('nearbyMap.privateIp'), tx('nearbyMap.privateMeans')]]} />
            <Pair title={tx('nearbyMap.askChange')} items={[[tx('nearbyMap.staticIp'), tx('nearbyMap.staticMeans')], [tx('nearbyMap.dynamicIp'), tx('nearbyMap.dynamicMeans')]]} />
          </div>
          <p>{tx('nearbyMap.twoQuestionsNote')}</p>
        </section>
        <section>
          <h3>{tx('nearbyMap.sayTitle')}</h3>
          <dl className="outside__talk">
            {TALK.map(([say, means]) => (
              <div key={say}><dt>{tx(say)}</dt><dd>{tx(means)}</dd></div>
            ))}
          </dl>
          <Button size="sm" onClick={() => onAsk(tx('nearbyMap.askOutside'))}>{tx('nearbyMap.askMore')}</Button>
        </section>
      </div>
    </Card>
  )
}

function Hidden({ icon, name, addresses = [] }: { icon: 'this' | 'container' | 'other'; name: string; addresses?: string[] }) {
  return (
    <article className="netmap__host netmap__host--quiet">
      <header>
        <MapIcon kind={icon} />
        <div>
          <strong>{name}</strong>
          <span>{tx('nearbyMap.privateIp')} <code>{addresses.join(', ')}</code></span>
        </div>
      </header>
    </article>
  )
}

/** A request on its way, and whether it gets past the edge of the network */
function Way({ from, fromText, to, toText, state }: { from: 'this' | 'internet'; fromText: string; to: 'this' | 'internet'; toText: string; state: 'open' | 'silent' }) {
  return (
    <div className={`knock knock--${state}`} aria-hidden>
      <div className="knock__end"><MapIcon kind={from} /><span>{fromText}</span></div>
      <div className="knock__way"><i /></div>
      <div className="knock__stop"><DoorGlyph state={state} /></div>
      <div className="knock__rest" />
      <div className="knock__end"><MapIcon kind={to} /><span>{toText}</span></div>
    </div>
  )
}

function Pair({ title, items }: { title: string; items: [string, string][] }) {
  return (
    <div className="outside__pair">
      <h4>{title}</h4>
      <dl>{items.map(([name, means]) => <div key={name}><dt>{name}</dt><dd>{means}</dd></div>)}</dl>
    </div>
  )
}
