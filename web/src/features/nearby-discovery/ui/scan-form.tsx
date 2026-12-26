import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { discoveryApi, type DiscoveryAgent, type DiscoveryOverview, type ScanPlan, type ScanScope } from '@/shared/api'
import { tr, tx } from '@/shared/i18n'
import { Alert, Button, Card, Checkbox, Field, Labeled, Term } from '@/shared/ui'
import { wholeNetwork } from '../model/map'
import { checkCidr, parsePorts } from '../model/ports'
import { useStartScan } from '../model/queries'
import { scanLabel } from '../model/scan-label'
import { ownRange, tasksOf, viewpointOf, type Task } from '../model/viewpoint'
import { NetworkConfirm, type Permission } from './network-confirm'
import { Refusing } from './refusing'

interface Props {
  overview: DiscoveryOverview
  /** Agents that can look around */
  able: DiscoveryAgent[]
  agent: DiscoveryAgent
  task: Task
  onAgent(id: string): void
  onTask(t: Task): void
  counting: boolean
  countError: string | null
  onCount(): void
  onStarted(id: string): void
}

/** Choose where to look from and what to do there. A scan is confirmed first, counting sends nothing and starts at once */
export function ScanForm({ overview, able, agent, task, onAgent, onTask, counting, countError, onCount, onStarted }: Props) {
  const from = viewpointOf(agent)
  const docker = from === 'docker'
  const [cidr, setCidr] = useState(() => ownRange(agent))
  const canSelf = !!agent.computer?.length
  const tasks = tasksOf(agent)
  const now = (!tasks.includes(task) || (task === 'computer' && !canSelf)) ? 'network' : task
  const [ports, setPorts] = useState(overview.default_ports.join(', '))
  const [plan, setPlan] = useState<ScanPlan | null>(null)
  const [authorized, setAuthorized] = useState(false)
  const [permission, setPermission] = useState<Permission | null>(null)

  const scope: ScanScope = now === 'network' ? 'network' : 'computer'
  const cidrErr = scope === 'network' && cidr.trim() ? checkCidr(cidr) : null
  const whole = !cidrErr && wholeNetwork(cidr)
  const parsed = parsePorts(ports)
  const portsErr = parsed.bad ? tx('nearbyDiscovery.notAPort', { bad: parsed.bad }) : parsed.ports.length > 16 ? tx('nearbyDiscovery.upTo16Ports') : null
  const input = { agent_id: agent.id, scope, cidr: scope === 'network' ? cidr.trim() : undefined, ports: parsed.ports }
  const check = useMutation({ mutationFn: discoveryApi.plan, onSuccess: (p) => { setPlan(p); setAuthorized(false); setPermission(null) } })
  const start = useStartScan()
  const pickTask = (t: Task) => { onTask(t); setPlan(null) }
  const refusing = overview.agents.filter((a) => !able.includes(a))
  const outside = able.some((a) => viewpointOf(a) === 'network')
  const TASKS = {
    count: [tx('nearbyMap.doCount'), tx('nearbyMap.doCountHint')],
    computer: [tx(docker ? 'nearbyMap.doDockerHost' : 'nearbyMap.doComputer'), tx(canSelf ? 'nearbyMap.doComputerHint' : 'nearbyMap.thisComputerUnavailable')],
    network: docker ? [tx('nearbyMap.doDocker'), tx('nearbyMap.doDockerHint')] : [tx('nearbyMap.doNetwork'), tx('nearbyMap.doNetworkHint')],
  }

  return (
    <Card title={tx('nearbyMap.lookAround')} sub={tx('nearbyMap.noLoad')}>
      <div className="discovery__form">
        <fieldset className="scopes">
          <legend>{tx('nearbyMap.lookFrom')}</legend>
          {(['network', 'docker'] as const).map((v) => {
            const here = able.filter((a) => viewpointOf(a) === v)
            if (!here.length && v === 'docker') return null
            const a = v === from ? agent : here[0]
            const range = a ? ownRange(a) : ''
            return (
              <label key={v} className="scopes__item">
                <input type="radio" name="scan-from" data-ui={`nearby-from-${v}`} checked={from === v} disabled={!a} onChange={() => a && onAgent(a.id)} />
                <strong>{v === 'docker' ? tx('nearbyMap.fromDocker') : a ? tx('nearbyMap.fromNetwork', { name: a.name }) : tx('nearbyMap.fromNetworkMissing')}</strong>
                <span>
                  {!a ? tr('nearbyMap.withoutDocker', { code: <code>sgrinder start</code> }) : tx(v === 'docker' ? 'nearbyMap.fromDockerHint' : 'nearbyMap.fromNetworkHint')}
                  {range && <> <code>{range}</code></>}
                </span>
              </label>
            )
          })}
        </fieldset>
        {able.filter((a) => viewpointOf(a) === from).length > 1 && (
          <Labeled label={tx('common.agent')}>
            <select className="input" value={agent.id} onChange={(e) => onAgent(e.target.value)}>
              {able.filter((a) => viewpointOf(a) === from).map((a) => (
                <option key={a.id} value={a.id}>{a.name} ({a.host}){a.state !== 'ready' ? tx('nearbyDiscovery.busy') : ''}</option>
              ))}
            </select>
          </Labeled>
        )}
        {refusing.length > 0 && <div className="discovery__hint"><Refusing agents={refusing} /></div>}
        <fieldset className="scopes scopes--steps">
          <legend>{tx('nearbyMap.whatToDo')}</legend>
          {tasks.map((t) => (
            <label key={t} className="scopes__item">
              <input type="radio" name="scan-task" data-ui={`nearby-task-${t}`} checked={now === t} disabled={t === 'computer' && !canSelf} onChange={() => pickTask(t)} />
              <strong>{TASKS[t][0]}</strong>
              <span>{TASKS[t][1]}</span>
            </label>
          ))}
        </fieldset>
        {now === 'network' && (
          <>
            {docker && !outside && <Alert>{tx('nearbyDiscovery.theAgentRunsInsideA')}</Alert>}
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
                <button type="button" className="chip discovery__net" onClick={() => { setCidr(whole); setPlan(null) }}>{tx('nearbyMap.useWholeNetwork', { cidr: whole })}</button>
              </div>
            )}
            {(docker ? !outside : !ownRange(agent)) && (
              <details className="advanced">
                <summary>{tx('nearbyMap.findMyAddress')}</summary>
                <ul className="settings-list">
                  <li>{tx('nearbyMap.findOnMac')}</li>
                  <li>{tx('nearbyMap.findOnWindows')}</li>
                  <li>{tx('nearbyMap.findOnLinux')}</li>
                  <li>{tx('nearbyMap.findThen')}</li>
                </ul>
              </details>
            )}
          </>
        )}
        {now !== 'count' && (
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
        )}
      </div>
      {now === 'count' && (
        <div className="discovery__actions">
          <Button variant="primary" data-ui="nearby-count-start" disabled={counting} onClick={onCount}>{tx('nearbyMap.quietButton')}</Button>
        </div>
      )}
      {now === 'count' && countError && <Alert tone="critical">{countError}</Alert>}
      {now !== 'count' && !plan && (
        <div className="discovery__actions">
          <Button
            variant="primary"
            disabled={!!cidrErr || !!portsErr || (scope === 'network' && !cidr.trim()) || check.isPending}
            onClick={() => check.mutate(input)}
          >{tx('nearbyDiscovery.checkRange')}</Button>
        </div>
      )}
      {now !== 'count' && check.error && !plan && <Alert tone="critical">{check.error.message}</Alert>}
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
