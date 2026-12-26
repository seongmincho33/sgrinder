import { Link } from 'react-router'
import { askAssistant } from '@/features/assistant-chat'
import { DiscoverySwitch, NearbyExplorer, useDiscoveryOverview } from '@/features/nearby-discovery'
import { tx } from '@/shared/i18n'
import { API_MODE } from '@/shared/config'
import { Alert, Term } from '@/shared/ui'

/** Screen that finds HTTP servers near an agent and suggests test targets and scripts */
export function DiscoverPage() {
  const overview = useDiscoveryOverview()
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
        <NearbyExplorer overview={overview.data} onAsk={(text) => askAssistant({ text })} />
      )}
    </main>
  )
}
