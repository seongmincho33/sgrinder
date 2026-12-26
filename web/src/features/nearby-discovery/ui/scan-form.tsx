import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { discoveryApi, type DiscoveryOverview, type ScanPlan } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { Alert, Button, Card, Checkbox, Field, Labeled, Term } from '@/shared/ui'
import { checkCidr, parsePorts } from '../model/ports'
import { useStartScan } from '../model/queries'

/** Choose an agent and a range, confirm the scope, and start the scan */
export function ScanForm({ overview, onStarted }: { overview: DiscoveryOverview; onStarted(id: string): void }) {
  const agents = overview.agents
  const [agentId, setAgentId] = useState(() => agents.find((a) => a.supported && a.allowed && a.state === 'ready')?.id ?? agents[0]?.id ?? '')
  const agent = agents.find((a) => a.id === agentId)
  const suggestFor = (id: string) =>
    agents.find((a) => a.id === id)?.networks.find((n) => n.private && !n.container)?.suggested ?? ''
  const [cidr, setCidr] = useState(() => suggestFor(agentId))
  const [ports, setPorts] = useState(overview.default_ports.join(', '))
  const [plan, setPlan] = useState<ScanPlan | null>(null)
  const [authorized, setAuthorized] = useState(false)

  const cidrErr = cidr.trim() ? checkCidr(cidr) : null
  const parsed = parsePorts(ports)
  const portsErr = parsed.bad ? tx('nearbyDiscovery.notAPort', { bad: parsed.bad }) : parsed.ports.length > 16 ? tx('nearbyDiscovery.upTo16Ports') : null
  const input = { agent_id: agentId || undefined, cidr: cidr.trim() || undefined, ports: parsed.ports }
  const check = useMutation({ mutationFn: discoveryApi.plan, onSuccess: (p) => { setPlan(p); setAuthorized(false) } })
  const start = useStartScan()

  if (!agents.length) {
    return <Alert>{tx('nearbyDiscovery.noAgentsAreConnectedStart')}</Alert>
  }
  const onlyContainer = !!agent && agent.networks.length > 0 && agent.networks.every((n) => n.container || !n.private)

  return (
    <Card title={tx('nearbyDiscovery.scanRange')} sub={tx('nearbyDiscovery.searchesOnlyInsideTheNetwork')}>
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
        {agent && !agent.supported && (
          <Alert>{tx('nearbyDiscovery.thisAgentIsAnOlder')}</Alert>
        )}
        {agent && agent.supported && !agent.allowed && (
          <Alert>{tx('nearbyDiscovery.thisAgentWasStartedWith')}</Alert>
        )}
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
        <Field
          label={tx('nearbyDiscovery.ports')}
          value={ports}
          spellCheck={false}
          onChange={(e) => { setPorts(e.target.value); setPlan(null) }}
          error={portsErr ?? undefined}
          hint={tx('nearbyDiscovery.separatedByCommasUpTo')}
        />
      </div>
      {!plan && (
        <div className="discovery__actions">
          <Button
            variant="primary"
            disabled={!!cidrErr || !!portsErr || !cidr.trim() || check.isPending}
            onClick={() => check.mutate(input)}
          >{tx('nearbyDiscovery.checkRange')}</Button>
        </div>
      )}
      {check.error && !plan && <Alert tone="critical">{check.error.message}</Alert>}
      {plan && (
        <div className="confirm-card discovery__confirm" role="group" aria-label={tx('nearbyDiscovery.confirmScan')}>
          <div className="confirm-card__head">
            <span className="confirm-card__badge">{tx('nearbyDiscovery.confirmationNeeded')}</span>
            <strong>{tx('nearbyDiscovery.nearbyServerScan', { cidr: plan.cidr })}</strong>
          </div>
          <dl className="confirm-card__details">
            <div><dt>{tx('common.agent')}</dt><dd>{plan.agent_name}</dd></div>
            <div><dt>{tx('nearbyDiscovery.range2')}</dt><dd>{tx('nearbyDiscovery.addressesPorts', { hosts: plan.hosts, n: plan.ports.length, list: plan.ports.join(', ') })}</dd></div>
            <div><dt>{tx('nearbyDiscovery.speed')}</dt><dd>{tx('nearbyDiscovery.connectionAttemptsPerSecondPort', { rate: plan.rate, secs: plan.estimated_secs })}</dd></div>
            <div><dt>{tx('nearbyDiscovery.whatIsSent')}</dt><dd>{tx('nearbyDiscovery.about15GetRequestsPer')}</dd></div>
          </dl>
          <Checkbox
            checked={authorized}
            onChange={setAuthorized}
            label={tx('nearbyDiscovery.iManageThisNetworkRange')}
          />
          <div className="confirm-card__actions">
            <Button
              variant="primary"
              size="sm"
              disabled={!authorized || start.isPending}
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
