import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { discoveryApi, type DiscoveryAgent, type DiscoveryOverview, type ScanPlan, type ScanScope } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { Alert, Button, Card, Checkbox, Field, Labeled, Term } from '@/shared/ui'
import { inContainer, ownRange, wholeNetwork } from '../model/agents'
import { checkCidr, parsePorts } from '../model/ports'
import { useStartScan } from '../model/queries'
import { scanLabel } from '../model/scan-label'
import { NetworkConfirm, type Permission } from './network-confirm'
import { Refusing } from './refusing'

interface Props {
  overview: DiscoveryOverview
  /** Agents that can look around */
  able: DiscoveryAgent[]
  agent: DiscoveryAgent
  onAgent(id: string): void
  onStarted(id: string): void
}

/** Choose what to scan. Nothing is sent before the person has seen the range and confirmed it */
export function ScanForm({ overview, able, agent, onAgent, onStarted }: Props) {
  const container = inContainer(agent)
  const [cidr, setCidr] = useState(() => ownRange(agent))
  const canSelf = !!agent.computer?.length
  const [task, setTask] = useState<ScanScope>('computer')
  const scope = canSelf ? task : 'network'
  const [ports, setPorts] = useState(overview.default_ports.join(', '))
  const [plan, setPlan] = useState<ScanPlan | null>(null)
  const [authorized, setAuthorized] = useState(false)
  const [permission, setPermission] = useState<Permission | null>(null)

  const cidrErr = scope === 'network' && cidr.trim() ? checkCidr(cidr) : null
  const whole = !cidrErr && wholeNetwork(cidr)
  const parsed = parsePorts(ports)
  const portsErr = parsed.bad ? tx('nearbyDiscovery.notAPort', { bad: parsed.bad }) : parsed.ports.length > 16 ? tx('nearbyDiscovery.upTo16Ports') : null
  const input = { agent_id: agent.id, scope, cidr: scope === 'network' ? cidr.trim() : undefined, ports: parsed.ports }
  const check = useMutation({ mutationFn: discoveryApi.plan, onSuccess: (p) => { setPlan(p); setAuthorized(false); setPermission(null) } })
  const start = useStartScan()
  const pickTask = (t: ScanScope) => { setTask(t); setPlan(null) }
  const refusing = overview.agents.filter((a) => !able.includes(a))
  const TASKS = {
    computer: [tx('nearbyDiscovery.doComputer'), tx(canSelf ? 'nearbyDiscovery.doComputerHint' : 'nearbyDiscovery.thisComputerUnavailable')],
    network: [tx('nearbyDiscovery.doNetwork'), tx('nearbyDiscovery.doNetworkHint')],
  }

  return (
    <Card title={tx('nearbyDiscovery.lookAround')} sub={tx('nearbyDiscovery.noLoad')}>
      <div className="discovery__form">
        {able.length > 1 && (
          <Labeled label={tx('common.agent')}>
            <select className="input" value={agent.id} onChange={(e) => onAgent(e.target.value)}>
              {able.map((a) => (
                <option key={a.id} value={a.id}>{a.name} ({a.host}){a.state !== 'ready' ? tx('nearbyDiscovery.busy') : ''}</option>
              ))}
            </select>
          </Labeled>
        )}
        {refusing.length > 0 && <div className="discovery__hint"><Refusing agents={refusing} /></div>}
        <fieldset className="scopes">
          <legend>{tx('nearbyDiscovery.whatToDo')}</legend>
          {(['computer', 'network'] as const).map((t) => (
            <label key={t} className="scopes__item">
              <input type="radio" name="scan-task" data-ui={`nearby-task-${t}`} checked={scope === t} disabled={t === 'computer' && !canSelf} onChange={() => pickTask(t)} />
              <strong>{TASKS[t][0]}</strong>
              <span>{TASKS[t][1]}</span>
            </label>
          ))}
        </fieldset>
        {scope === 'network' && (
          <>
            {container && <Alert>{tx('nearbyDiscovery.theAgentRunsInsideA')}</Alert>}
            {agent.networks.length > 1 && (
              <div className="discovery__nets">
                <span className="discovery__nets-label">{tx('nearbyDiscovery.agentNetworks')}</span>
                {agent.networks.map((n) => (
                  <button
                    key={n.iface + n.addr}
                    type="button"
                    className="chip discovery__net"
                    disabled={!n.private}
                    title={n.container ? tx('nearbyDiscovery.thisIsAContainersInternal') : tx('nearbyDiscovery.useThisRange')}
                    onClick={() => { setCidr(n.suggested); setPlan(null) }}
                  >
                    {n.iface} {n.addr} → {n.suggested}
                    {n.container && tx('nearbyDiscovery.container')}
                  </button>
                ))}
              </div>
            )}
            <Field
              label={<Term id="cidr">{tx('nearbyDiscovery.range')}</Term>}
              placeholder="10.0.1.0/24"
              value={cidr}
              spellCheck={false}
              onChange={(e) => { setCidr(e.target.value); setPlan(null) }}
              error={cidrErr ?? undefined}
              hint={tx('nearbyDiscovery.privateRangeNoLargerThan')}
            />
            {whole && (
              <div className="discovery__nets">
                <button type="button" className="chip discovery__net" onClick={() => { setCidr(whole); setPlan(null) }}>{tx('nearbyDiscovery.useWholeNetwork', { cidr: whole })}</button>
              </div>
            )}
            {(container || !ownRange(agent)) && (
              <details className="advanced">
                <summary>{tx('nearbyDiscovery.findMyAddress')}</summary>
                <ul className="settings-list">
                  <li>{tx('nearbyDiscovery.findOnMac')}</li>
                  <li>{tx('nearbyDiscovery.findOnWindows')}</li>
                  <li>{tx('nearbyDiscovery.findOnLinux')}</li>
                  <li>{tx('nearbyDiscovery.findThen')}</li>
                </ul>
              </details>
            )}
          </>
        )}
        <details className="advanced" open={!!portsErr || undefined}>
          <summary>{tx('nearbyDiscovery.ports')}</summary>
          <Field
            label={tx('nearbyDiscovery.ports')}
            value={ports}
            spellCheck={false}
            onChange={(e) => { setPorts(e.target.value); setPlan(null) }}
            error={portsErr ?? undefined}
            hint={tx('nearbyDiscovery.separatedByCommasUpTo')}
          />
        </details>
      </div>
      {!plan && (
        <div className="discovery__actions">
          <Button
            variant="primary"
            disabled={!!cidrErr || !!portsErr || (scope === 'network' && !cidr.trim()) || check.isPending}
            onClick={() => check.mutate(input)}
          >{tx('nearbyDiscovery.checkRange')}</Button>
        </div>
      )}
      {check.error && !plan && <Alert tone="critical">{check.error.message}</Alert>}
      {plan && (
        <div className="confirm-card discovery__confirm" role="group" aria-label={tx('nearbyDiscovery.confirmScan')}>
          <div className="confirm-card__head">
            <span className="confirm-card__badge">{tx('nearbyDiscovery.confirmationNeeded')}</span>
            <strong>{tx('nearbyDiscovery.nearbyServerScan', { cidr: scanLabel(plan) })}</strong>
          </div>
          <dl className="confirm-card__details">
            <div><dt>{tx('common.agent')}</dt><dd>{plan.agent_name}</dd></div>
            <div><dt>{tx('nearbyDiscovery.range2')}</dt><dd>{tx('nearbyDiscovery.addressesPorts', { hosts: plan.hosts, n: plan.ports.length, list: plan.ports.join(', ') })}</dd></div>
            <div><dt>{tx('nearbyDiscovery.speed')}</dt><dd>{tx('nearbyDiscovery.connectionAttemptsPerSecondPort', { rate: plan.rate, secs: plan.estimated_secs })}</dd></div>
            <div><dt>{tx('nearbyDiscovery.whatIsSent')}</dt><dd>{tx('nearbyDiscovery.sentDetails')}</dd></div>
          </dl>
          {plan.cidr ? (
            <NetworkConfirm
              plan={plan}
              networks={agent.networks}
              value={permission}
              onChange={setPermission}
              onOnlyThisComputer={canSelf ? () => pickTask('computer') : undefined}
            />
          ) : (
            <Checkbox
              checked={authorized}
              onChange={setAuthorized}
              label={tx('nearbyDiscovery.iManageThisNetworkRange')}
            />
          )}
          <div className="confirm-card__actions">
            <Button
              variant="primary"
              size="sm"
              disabled={!(plan.cidr ? permission === 'manage' || permission === 'allowed' : authorized) || start.isPending}
              onClick={() => start.mutate(input, { onSuccess: (s) => { setPlan(null); onStarted(s.id) } })}
            >{tx('nearbyDiscovery.startScan')}</Button>
            <Button size="sm" onClick={() => setPlan(null)}>{tx('common.cancel')}</Button>
          </div>
          {start.error && <Alert tone="critical">{start.error.message}</Alert>}
        </div>
      )}
    </Card>
  )
}
