import { Link } from 'react-router'
import { AgentStateBadge, useAgentMonitor, useAgents } from '@/entities/agent'
import { MonitorCharts } from '@/entities/monitor'
import { AgentBulkActions, ApproveToggle } from '@/features/agent-control'
import { tx } from '@/shared/i18n'
import { Alert, Card, Empty } from '@/shared/ui'

const ago = (latest: number) => (v: number) => {
  const s = Math.round(latest - v)
  return s <= 0 ? tx('agentMonitor.now') : `-${s}s`
}

/** One agent's details, and its CPU, memory and network over the last 5 minutes. */
export function AgentMonitor({ id }: { id: string }) {
  const agents = useAgents(3000)
  const mon = useAgentMonitor(id)
  const a = agents.data?.find((x) => x.id === id)
  if (agents.isPending) return <Empty>{tx('common.loading')}</Empty>
  if (!a) return <Alert tone="critical">{tx('agentMonitor.thereIsNoAgent', { id })}</Alert>
  const samples = mon.data ?? []
  const last = samples.at(-1)?.elapsed_secs ?? 0
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Card
        title={a.name}
        actions={
          <span className="toolbar">
            <ApproveToggle id={a.id} approved={a.approved} name={a.name} />
            <AgentBulkActions ids={[a.id]} single />
          </span>
        }
      >
        <dl className="dl">
          <div>
            <dt>{tx('common.status')}</dt>
            <dd>
              <AgentStateBadge state={a.state} />
            </dd>
          </div>
          <div>
            <dt>{tx('common.address')}</dt>
            <dd>
              {a.host}:{a.port}
            </dd>
          </div>
          <div>
            <dt>{tx('common.region')}</dt>
            <dd>{a.region}</dd>
          </div>
          <div>
            <dt>{tx('common.version')}</dt>
            <dd>{a.version}</dd>
          </div>
          <div>
            <dt>{tx('agentMonitor.runningTest')}</dt>
            <dd>{a.test_id ? <Link to={`/tests/${a.test_id}`}>{a.test_id}</Link> : '-'}</dd>
          </div>
        </dl>
      </Card>
      <Card title={tx('agentMonitor.resourceUsage')} sub={tx('agentMonitor.last5MinutesUpdatedEvery')}>
        {a.state === 'offline' && !samples.length ? <Empty>{tx('agentMonitor.thisAgentIsDisconnected')}</Empty> : <MonitorCharts samples={samples} formatX={ago(last)} />}
      </Card>
    </div>
  )
}
