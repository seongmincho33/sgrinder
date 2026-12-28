import type { NetInfo, ScanPlan } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { Alert, Button } from '@/shared/ui'
import { networkOf } from '../model/agents'

export type Permission = 'manage' | 'allowed' | 'no'

const ANSWERS = [
  ['manage', 'nearbyDiscovery.confirmManage'],
  ['allowed', 'nearbyDiscovery.confirmAllowed'],
  ['no', 'nearbyDiscovery.confirmNo'],
] as const

/** Asks whose network it is, with what helps to notice a mistake. Nothing is chosen in advance. */
export function NetworkConfirm({ plan, networks, value, onChange, onOnlyThisComputer }: {
  plan: ScanPlan
  networks: NetInfo[]
  value: Permission | null
  onChange(v: Permission): void
  /** Missing when this agent can't look at its own computer */
  onOnlyThisComputer?: () => void
}) {
  const net = networkOf(plan.cidr, networks)
  return (
    <>
      <dl className="confirm-card__details">
        <div>
          <dt>{tx('nearbyDiscovery.confirmNetwork')}</dt>
          <dd>{net ? tx('nearbyDiscovery.confirmVia', { addr: net.addr, iface: net.iface }) : <strong>{tx('nearbyDiscovery.confirmFar')}</strong>}</dd>
        </div>
      </dl>
      <ul className="permit__facts">
        <li>{tx('nearbyDiscovery.confirmWho')}</li>
        <li>{tx('nearbyDiscovery.confirmSameRange')}</li>
        <li>{tx('nearbyDiscovery.confirmFine')}</li>
        <li>{tx('nearbyDiscovery.confirmNotFine')}</li>
      </ul>
      <fieldset className="permit" data-ui="nearby-permission">
        <legend>{tx('nearbyDiscovery.confirmQuestion')}</legend>
        {ANSWERS.map(([v, text]) => (
          <label key={v}>
            <input type="radio" name="scan-permission" checked={value === v} onChange={() => onChange(v)} />
            {tx(text)}
          </label>
        ))}
      </fieldset>
      {value === 'no' && (
        <Alert tone="warning">
          {tx('nearbyDiscovery.confirmNoHelp')}
          {onOnlyThisComputer && <div className="discovery__actions"><Button size="sm" onClick={onOnlyThisComputer}>{tx('nearbyDiscovery.onlyThisComputer')}</Button></div>}
        </Alert>
      )}
    </>
  )
}
