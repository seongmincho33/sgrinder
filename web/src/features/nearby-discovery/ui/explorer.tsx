import { useMutation } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { discoveryApi, type DiscoveryAgent, type DiscoveryOverview, type KnownNeighbors } from '@/shared/api'
import { languageCode, tr, tx } from '@/shared/i18n'
import { Alert, Button, Card, Tabs } from '@/shared/ui'
import { scanLabel } from '../model/scan-label'
import { lookouts, type Task } from '../model/viewpoint'
import { CountMap } from './network-map'
import { OutsideView } from './outside-view'
import { Refusing } from './refusing'
import { ScanForm } from './scan-form'
import { ScanResults } from './scan-results'

const WHY_NOT = { container: 'nearbyMap.quietContainer', no_network: 'nearbyMap.quietNoNetwork', unreadable: 'nearbyMap.quietUnreadable' } as const

type Side = 'inside' | 'outside'

/** Where to look from, what to do there, and one place below for whatever came out of it */
export function NearbyExplorer({ overview, onAsk }: { overview: DiscoveryOverview; onAsk(text: string): void }) {
  const able = lookouts(overview.agents)
  const [agentId, setAgentId] = useState<string | null>(null)
  const agent = able.find((a) => a.id === agentId) ?? able[0]
  const [task, setTask] = useState<Task>('computer')
  /** A scan, or "count" for the last count. null: the newest scan */
  const [shown, setShown] = useState<string | null>(null)
  /** Which side of the network the map shows it from */
  const [side, setSide] = useState<Side>('inside')
  const show = (id: string) => { setShown(id); setSide('inside') }
  const form = useRef<HTMLDivElement>(null)
  const count = useMutation({
    mutationFn: async (a: DiscoveryAgent) => ({ agent: a, known: await discoveryApi.countNeighbors(a.id) }),
    onSuccess: () => show('count'),
  })
  const scans = overview.scans
  const showCount = shown === 'count' && !!count.data
  const scanId = showCount ? null : shown && shown !== 'count' ? shown : (scans[0]?.id ?? null)
  const lookCloser = (a: DiscoveryAgent) => {
    setAgentId(a.id)
    setTask('network')
    form.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }

  return (
    <>
      <div ref={form} className="discovery__chosen">
        {agent ? (
          <ScanForm
            key={agent.id}
            overview={overview}
            able={able}
            agent={agent}
            task={task}
            onAgent={setAgentId}
            onTask={setTask}
            counting={count.isPending}
            countError={count.error?.message ?? null}
            onCount={() => count.mutate(agent)}
            onStarted={show}
          />
        ) : (
          <Alert>{overview.agents.length ? <Refusing agents={overview.agents} /> : tx('nearbyDiscovery.noAgentsAreConnectedStart')}</Alert>
        )}
      </div>
      {agent && <Tabs<Side> value={side} onChange={setSide} ui="nearby-side" items={[{ value: 'inside', label: tx('nearbyMap.sideInside') }, { value: 'outside', label: tx('nearbyMap.sideOutside') }]} />}
      {agent && side === 'outside' && <OutsideView key={agent.id} agent={agent} devices={count.data?.agent.id === agent.id && count.data.known.result === 'counted' ? count.data.known.devices : null} onAsk={onAsk} />}
      {(side === 'inside' || !agent) && (
        <>
          {!showCount && !scanId && <p className="discovery__hint">{tx('nearbyMap.insideEmpty')}</p>}
          {showCount && <CountResult agent={count.data!.agent} known={count.data!.known} onLookCloser={() => lookCloser(count.data!.agent)} />}
          {scanId && <ScanResults key={scanId} id={scanId} agents={overview.agents} flawsDate={overview.flaws_date} onAsk={onAsk} />}
          {(scans.length > 1 || (showCount && scans.length > 0)) && (
            <div className="discovery__history">{tr('discover.earlierScans', { list: scans.map((s) => (
              <button key={s.id} type="button" className="chip discovery__net" aria-pressed={s.id === scanId} onClick={() => setShown(s.id)}>{tx('discover.cidrTimeNFound', { cidr: scanLabel(s), time: new Date(s.started_at_unix_ms).toLocaleTimeString(languageCode()), n: s.services })}</button>
            )) })}</div>
          )}
        </>
      )}
    </>
  )
}

function CountResult({ agent, known, onLookCloser }: { agent: DiscoveryAgent; known: KnownNeighbors; onLookCloser(): void }) {
  if (known.result !== 'counted') return <Alert>{tx(WHY_NOT[known.result])}</Alert>
  return (
    <Card title={tx('nearbyMap.quietResult', { n: known.devices })} sub={known.router ? tx('nearbyMap.quietRouter') : undefined}>
      <div className="discovery__results" data-ui="nearby-count" role="status">
        <CountMap agentName={agent.name} known={known} />
        <div className="discovery__next">
          <p>{tx('nearbyMap.countNext')}</p>
          <Button data-ui="nearby-look-closer" onClick={onLookCloser}>{tx('nearbyMap.countNextButton')}</Button>
        </div>
      </div>
    </Card>
  )
}
