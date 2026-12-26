import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { discoveryApi, type DiscoveryOverview, type ScanPlan, type ScanScope } from '@/shared/api'
import { tr, tx } from '@/shared/i18n'
import { Alert, Button, Card, Checkbox, Field, Labeled, Term } from '@/shared/ui'
import { wholeNetwork } from '../model/map'
import { checkCidr, parsePorts } from '../model/ports'
import { useStartScan } from '../model/queries'
import { scanLabel } from '../model/scan-label'
import { NetworkConfirm, type Permission } from './network-confirm'

/** Choose an agent and a range, confirm the scope, and start the scan */
export function ScanForm({ overview, onStarted }: { overview: DiscoveryOverview; onStarted(id: string): void }) {
  const agents = overview.agents
  const [agentId, setAgentId] = useState(() => agents.find((a) => a.supported && a.allowed && a.state === 'ready')?.id ?? agents[0]?.id ?? '')
  const agent = agents.find((a) => a.id === agentId)
  const suggestFor = (id: string) =>
    agents.find((a) => a.id === id)?.networks.find((n) => n.private && !n.container)?.suggested ?? ''
  const [cidr, setCidr] = useState(() => suggestFor(agentId))
  // The smallest look around first: the computer the agent runs on
  const canSelf = !!agent?.computer?.length
  const [picked, setPicked] = useState<ScanScope>('computer')
  const scope = canSelf ? picked : 'network'
  const [ports, setPorts] = useState(overview.default_ports.join(', '))
  const [plan, setPlan] = useState<ScanPlan | null>(null)
  const [authorized, setAuthorized] = useState(false)
  const [permission, setPermission] = useState<Permission | null>(null)

  const cidrErr = scope === 'network' && cidr.trim() ? checkCidr(cidr) : null
  const whole = !cidrErr && wholeNetwork(cidr)
  const parsed = parsePorts(ports)
  const portsErr = parsed.bad ? tx('nearbyDiscovery.notAPort', { bad: parsed.bad }) : parsed.ports.length > 16 ? tx('nearbyDiscovery.upTo16Ports') : null
  const input = { agent_id: agentId || undefined, scope, cidr: scope === 'network' ? cidr.trim() : undefined, ports: parsed.ports }
  const check = useMutation({ mutationFn: discoveryApi.plan, onSuccess: (p) => { setPlan(p); setAuthorized(false); setPermission(null) } })
  const start = useStartScan()

  if (!agents.length) {
    return <Alert>{tx('nearbyDiscovery.noAgentsAreConnectedStart')}</Alert>
  }
  const onlyContainer = !!agent && agent.networks.length > 0 && agent.networks.every((n) => n.container || !n.private)

  return (
    <Card title={tx('nearbyDiscovery.scanRange')} sub={tx('nearbyMap.noLoad')}>
      <div className="discovery__form">
        {agent && !agent.supported && (
          <Alert>{tx('nearbyDiscovery.thisAgentIsAnOlder')}</Alert>
        )}
        {agent && agent.supported && !agent.allowed && (
          <Alert>{tx('nearbyDiscovery.thisAgentWasStartedWith')}</Alert>
        )}
        <fieldset className="scopes">
          <legend>{tx('nearbyMap.whereToLook')}</legend>
          {(['computer', 'network'] as const).map((v) => (
            <label key={v} className="scopes__item">
              <input type="radio" name="scan-scope" data-ui={`nearby-scope-${v}`} checked={scope === v} disabled={v === 'computer' && !canSelf} onChange={() => { setPicked(v); setPlan(null) }} />
              <strong>{tx(v === 'computer' ? 'nearbyMap.thisComputer' : 'nearbyMap.wholeNetwork')}</strong>
              <span>{v === 'network' ? tx('nearbyMap.wholeNetworkHint') : canSelf ? tx('nearbyMap.thisComputerHint', { name: agent.name }) : tx('nearbyMap.thisComputerUnavailable')}</span>
            </label>
          ))}
        </fieldset>
        {scope === 'network' && (
          <>
            {agent && agent.networks.length > 0 && (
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
            {onlyContainer && (
              <Alert>{tx('nearbyDiscovery.theAgentRunsInsideA')}</Alert>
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
                <button type="button" className="chip discovery__net" onClick={() => { setCidr(whole); setPlan(null) }}>{tx('nearbyMap.useWholeNetwork', { cidr: whole })}</button>
              </div>
            )}
            <details className="advanced">
              <summary>{tx('nearbyMap.findMyAddress')}</summary>
              <ul className="settings-list">
                <li>{tx('nearbyMap.findOnMac')}</li>
                <li>{tx('nearbyMap.findOnWindows')}</li>
                <li>{tx('nearbyMap.findOnLinux')}</li>
                <li>{tx('nearbyMap.findThen')}</li>
                {onlyContainer && <li>{tr('nearbyMap.withoutDocker', { code: <code>sgrinder start</code> })}</li>}
              </ul>
            </details>
          </>
        )}
        <details className="advanced" open={agents.length > 1 || !!portsErr || undefined}>
          <summary>{tx('nearbyMap.agentAndPorts')}</summary>
          <div className="discovery__form">
            <Labeled label={tx('common.agent')}>
              <select className="input" value={agentId} onChange={(e) => { setAgentId(e.target.value); setCidr(suggestFor(e.target.value)); setPlan(null) }}>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.host}){!a.supported ? tx('nearbyDiscovery.needsUpdate') : !a.allowed ? tx('nearbyDiscovery.refusesScans') : a.state !== 'ready' ? tx('nearbyDiscovery.busy') : ''}
                  </option>
                ))}
              </select>
            </Labeled>
            <Field
              label={tx('nearbyDiscovery.ports')}
              value={ports}
              spellCheck={false}
              onChange={(e) => { setPorts(e.target.value); setPlan(null) }}
              error={portsErr ?? undefined}
              hint={tx('nearbyDiscovery.separatedByCommasUpTo')}
            />
          </div>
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
            <div><dt>{tx('nearbyDiscovery.whatIsSent')}</dt><dd>{tx('nearbyMap.whatIsSent')}</dd></div>
          </dl>
          {plan.cidr ? (
            <NetworkConfirm
              plan={plan}
              networks={agent?.networks ?? []}
              value={permission}
              onChange={setPermission}
              onOnlyThisComputer={canSelf ? () => { setPicked('computer'); setPlan(null) } : undefined}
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
