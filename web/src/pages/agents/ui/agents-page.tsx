import { AgentTable } from '@/widgets/agent-table'
import { Card } from '@/shared/ui'

export function AgentsPage() {
  return (
    <main className="page">
      <div className="page__head">
        <h1>에이전트</h1>
      </div>
      <Card>
        <AgentTable />
      </Card>
    </main>
  )
}
