import { AgentTable } from '@/widgets/agent-table'
import { Link } from 'react-router'
import { Card } from '@/shared/ui'

export function AgentsPage() {
  return (
    <main className="page">
      <div className="page__head">
        <h1>에이전트</h1>
        <Link to="/agents/discover" className="btn">
          주변 서버 찾기
        </Link>
      </div>
      <Card>
        <AgentTable />
      </Card>
    </main>
  )
}
