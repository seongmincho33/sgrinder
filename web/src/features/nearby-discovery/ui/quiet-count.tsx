import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { discoveryApi, type DiscoveryAgent, type KnownNeighbors } from '@/shared/api'
import { tx } from '@/shared/i18n'
import { Alert, Button, Card, Labeled } from '@/shared/ui'
import { MapIcon } from './map-icon'

/** More than this are only counted, not drawn */
const DRAWN = 40

const WHY_NOT = { container: 'nearbyMap.quietContainer', no_network: 'nearbyMap.quietNoNetwork', unreadable: 'nearbyMap.quietUnreadable' } as const

function Result({ known }: { known: KnownNeighbors }) {
  if (known.result !== 'counted') return <Alert>{tx(WHY_NOT[known.result])}</Alert>
  return (
    <div className="quiet__result" data-ui="nearby-count" role="status">
      <strong>{tx('nearbyMap.quietResult', { n: known.devices })}</strong>
      {known.router && <span>{tx('nearbyMap.quietRouter')}</span>}
      {known.devices > 0 && (
        <div className="quiet__devices" aria-hidden>
          {Array.from({ length: Math.min(known.devices, DRAWN) }, (_, i) => <MapIcon key={i} kind="this" />)}
        </div>
      )}
      <p>{tx('nearbyMap.quietFew')}</p>
    </div>
  )
}

/** How many devices are around, without sending them anything */
export function QuietCount({ agents }: { agents: DiscoveryAgent[] }) {
  const able = agents.filter((a) => a.supported && a.allowed)
  const [picked, setPicked] = useState('')
  const agent = able.find((a) => a.id === picked) ?? able[0]
  const count = useMutation({ mutationFn: discoveryApi.countNeighbors })
  if (!agent) return null
  return (
    <Card title={tx('nearbyMap.quietTitle')} sub={tx('nearbyMap.quietNote')}>
      <div className="quiet">
        {able.length > 1 && (
          <Labeled label={tx('common.agent')}>
            <select value={agent.id} onChange={(e) => { setPicked(e.target.value); count.reset() }}>
              {able.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Labeled>
        )}
        <div><Button data-ui="nearby-count-start" disabled={count.isPending} onClick={() => count.mutate(agent.id)}>{tx('nearbyMap.quietButton')}</Button></div>
        {count.data && <Result known={count.data} />}
        {count.error && <Alert tone="critical">{count.error.message}</Alert>}
      </div>
    </Card>
  )
}
