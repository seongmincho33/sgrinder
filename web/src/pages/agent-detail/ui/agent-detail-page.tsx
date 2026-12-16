import { Link, useParams } from 'react-router'
import { AgentMonitor } from '@/widgets/agent-monitor'

export function AgentDetailPage() {
  const { id = '' } = useParams()
  return (
    <main className="page">
      <div className="page__crumb">
        <Link to="/agents">에이전트</Link> / {id}
      </div>
      <AgentMonitor id={id} />
    </main>
  )
}
