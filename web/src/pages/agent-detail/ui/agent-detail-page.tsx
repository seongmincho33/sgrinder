import { Link, useParams } from 'react-router'
import { AgentMonitor } from '@/widgets/agent-monitor'
import { tx } from '@/shared/i18n'

export function AgentDetailPage() {
  const { id = '' } = useParams()
  return (
    <main className="page">
      <div className="page__crumb">
        <Link to="/agents">{tx('common.agents')}</Link> / {id}
      </div>
      <AgentMonitor id={id} />
    </main>
  )
}
