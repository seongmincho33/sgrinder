import { AgentTable } from '@/widgets/agent-table'
import { Link } from 'react-router'
import { tx } from '@/shared/i18n'
import { Card } from '@/shared/ui'

export function AgentsPage() {
  return (
    <main className="page">
      <div className="page__head">
        <h1>{tx('common.agents')}</h1>
        <Link to="/agents/discover" className="btn">{tx('common.findNearbyServers')}</Link>
      </div>
      <Card>
        <AgentTable />
      </Card>
    </main>
  )
}
