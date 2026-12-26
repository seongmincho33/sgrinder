import { useState } from 'react'
import { Link } from 'react-router'
import { askAssistant } from '@/features/assistant-chat'
import { DiscoverySwitch, QuietCount, ScanForm, scanLabel, ScanResults, useDiscoveryOverview } from '@/features/nearby-discovery'
import { languageCode, tr, tx } from '@/shared/i18n'
import { API_MODE } from '@/shared/config'
import { Alert, Term } from '@/shared/ui'

/** Screen that finds HTTP servers near an agent and suggests test targets and scripts */
export function DiscoverPage() {
  const overview = useDiscoveryOverview()
  const [picked, setPicked] = useState<string | null>(null)
  const latest = picked ?? overview.data?.scans[0]?.id ?? null
  return (
    <main className="page">
      <div className="page__head">
        <div>
          <div className="page__crumb">
            <Link to="/agents">{tx('common.agents')}</Link>
          </div>
          <h1>
            <Term id="discovery">{tx('common.findNearbyServers')}</Term>
          </h1>
        </div>
        {overview.data?.enabled && <DiscoverySwitch enabled />}
      </div>
      {API_MODE === 'mock' ? (
        <Alert>{tx('common.notAvailableInMockMode')}</Alert>
      ) : overview.isPending ? (
        <p>{tx('common.loading')}</p>
      ) : overview.isError ? (
        <Alert tone="critical">{overview.error.message}</Alert>
      ) : !overview.data.enabled ? (
        <DiscoverySwitch enabled={false} />
      ) : (
        <>
          <QuietCount agents={overview.data.agents} />
          <ScanForm overview={overview.data} onStarted={setPicked} />
          {latest && <ScanResults key={latest} id={latest} agents={overview.data.agents} flawsDate={overview.data.flaws_date} onAsk={(text) => askAssistant({ text })} />}
          {overview.data.scans.length > 1 && (
            <div className="discovery__history">{tr('discover.earlierScans', { list: overview.data.scans.map((s) => (
                <button key={s.id} type="button" className="chip discovery__net" aria-pressed={s.id === latest} onClick={() => setPicked(s.id)}>{tx('discover.cidrTimeNFound', { cidr: scanLabel(s), time: new Date(s.started_at_unix_ms).toLocaleTimeString(languageCode()), n: s.services })}</button>
              )) })}</div>
          )}
        </>
      )}
    </main>
  )
}
