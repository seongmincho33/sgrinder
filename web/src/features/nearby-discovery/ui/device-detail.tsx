import { tx } from '@/shared/i18n'
import { Card } from '@/shared/ui'
import { DOOR_STATES, STATE_TEXT, doorAnswers, type DoorState, type HostNode } from '../model/map'
import { DoorGlyph } from './door-strip'
import { MapIcon } from './map-icon'

const MEANS = { open: 'nearbyMap.openMeans', closed: 'nearbyMap.closedMeans', rejected: 'nearbyMap.rejectedMeans', silent: 'nearbyMap.silentMeans' } as const

/** A knock on the way from here to the device: how far it gets, and whether an answer comes back */
function Knock({ state }: { state: DoorState }) {
  return (
    <div className={`knock knock--${state}`} aria-hidden>
      <div className="knock__end"><MapIcon kind="this" /><span>{tx('nearbyMap.youKnock')}</span></div>
      <div className="knock__way"><i /></div>
      <div className="knock__stop"><DoorGlyph state={state} /></div>
      <div className="knock__rest" />
      <div className="knock__end"><MapIcon kind="other" /><span>{tx('nearbyMap.theDevice')}</span></div>
    </div>
  )
}

/** How one device answered at each door, what a block means, and what to do with a device nobody knows */
export function DeviceDetail({ host, ports }: { host: HostNode; ports: number[] }) {
  const answers = doorAnswers(host, ports)
  const states = DOOR_STATES.map((state) => ({ state, ports: answers.filter((a) => a.state === state).map((a) => a.port) })).filter((s) => s.ports.length)
  const blocked = states.some((s) => s.state === 'silent' || s.state === 'rejected')
  return (
    <Card title={<code>{host.ip}</code>} sub={tx('nearbyMap.howItAnswered')} data-ui="nearby-device">
      <div className="discovery__split">
        <ul className="knocks">
          {states.map((s) => (
            <li key={s.state}>
              <Knock state={s.state} />
              <strong>{tx(STATE_TEXT[s.state])}</strong> <code>{s.ports.join(', ')}</code>
              <p>{tx(MEANS[s.state])}</p>
            </li>
          ))}
        </ul>
        <div className="device">
          {states.some((s) => s.state === 'silent') && (
            <section>
              <h3>{tx('nearbyMap.whySilent')}</h3>
              <ul>
                <li>{tx('nearbyMap.whyFirewall')}</li>
                <li>{tx('nearbyMap.whyIsolated')}</li>
                <li>{tx('nearbyMap.whyAsleep')}</li>
              </ul>
              <p>{tx('nearbyMap.whyCantSay')}</p>
            </section>
          )}
          {blocked && <p>{tx('nearbyMap.blockedIsGood')}</p>}
          <section>
            <h3>{tx('nearbyMap.knowDevice')}</h3>
            <p>{tx('nearbyMap.knowWhy')}</p>
            <ol>
              <li>{tx('nearbyMap.knowFind', { ip: host.ip })}</li>
              <li>{tx('nearbyMap.knowUnused')}</li>
              <li>{tx('nearbyMap.knowUsed')}</li>
            </ol>
          </section>
        </div>
      </div>
    </Card>
  )
}
