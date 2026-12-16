import { AgentTable } from '@/widgets/agent-table'
import { Card, Term } from '@/shared/ui'

export function AgentsPage() {
  return (
    <main className="page">
      <div className="page__head">
        <h1>
          <Term id="agent">에이전트</Term>
        </h1>
      </div>
      <Card>
        <AgentTable />
      </Card>
    </main>
  )
}
