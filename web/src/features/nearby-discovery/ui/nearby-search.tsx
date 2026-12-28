import { useState } from 'react'
import type { DiscoveryOverview } from '@/shared/api'
import { languageCode, tr, tx } from '@/shared/i18n'
import { Alert } from '@/shared/ui'
import { lookouts } from '../model/agents'
import { scanLabel } from '../model/scan-label'
import { Refusing } from './refusing'
import { ScanForm } from './scan-form'
import { ScanResults } from './scan-results'

/** Finds HTTP servers to test: what to scan, and below it the servers of the newest or the chosen scan */
export function NearbySearch({ overview }: { overview: DiscoveryOverview }) {
  const able = lookouts(overview.agents)
  const [agentId, setAgentId] = useState<string | null>(null)
  const agent = able.find((a) => a.id === agentId) ?? able[0]
  const [shown, setShown] = useState<string | null>(null)
  const scans = overview.scans
  const scanId = shown ?? scans[0]?.id
  return (
    <>
      {agent ? (
        <ScanForm key={agent.id} overview={overview} able={able} agent={agent} onAgent={setAgentId} onStarted={setShown} />
      ) : (
        <Alert>{overview.agents.length ? <Refusing agents={overview.agents} /> : tx('nearbyDiscovery.noAgentsAreConnectedStart')}</Alert>
      )}
      {scanId && <ScanResults key={scanId} id={scanId} />}
      {scans.length > 1 && (
        <div className="discovery__history">{tr('discover.earlierScans', { list: scans.map((s) => (
          <button key={s.id} type="button" className="chip discovery__net" aria-pressed={s.id === scanId} onClick={() => setShown(s.id)}>{tx('discover.cidrTimeNFound', { cidr: scanLabel(s), time: new Date(s.started_at_unix_ms).toLocaleTimeString(languageCode()), n: s.services })}</button>
        )) })}</div>
      )}
    </>
  )
}
