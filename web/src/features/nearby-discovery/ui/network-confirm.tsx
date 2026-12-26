import type { NetInfo, ScanPlan } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { Alert, Button } from '@/shared/ui'
import { networkOf } from '../model/map'

export type Permission = 'manage' | 'allowed' | 'no'

const ANSWERS = [
  ['manage', 'nearbyMap.confirmManage'],
  ['allowed', 'nearbyMap.confirmAllowed'],
  ['no', 'nearbyMap.confirmNo'],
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
          <dt>{tx('nearbyMap.confirmNetwork')}</dt>
          <dd>{net ? tx('nearbyMap.confirmVia', { addr: net.addr, iface: net.iface }) : <strong>{tx('nearbyMap.confirmFar')}</strong>}</dd>
        </div>
      </dl>
      <ul className="permit__facts">
        <li>{tx('nearbyMap.confirmWho')}</li>
        <li>{tx('nearbyMap.confirmSameRange')}</li>
        <li>{tx('nearbyMap.confirmFine')}</li>
        <li>{tx('nearbyMap.confirmNotFine')}</li>
      </ul>
      <fieldset className="permit" data-ui="nearby-permission">
        <legend>{tx('nearbyMap.confirmQuestion')}</legend>
        {ANSWERS.map(([v, text]) => (
          <label key={v}>
            <input type="radio" name="scan-permission" checked={value === v} onChange={() => onChange(v)} />
            {tx(text)}
          </label>
        ))}
      </fieldset>
      {value === 'no' && (
        <Alert tone="warning">
          {tx('nearbyMap.confirmNoHelp')}
          {onOnlyThisComputer && <div className="discovery__actions"><Button size="sm" onClick={onOnlyThisComputer}>{tx('nearbyMap.onlyThisComputer')}</Button></div>}
        </Alert>
      )}
    </>
  )
}
