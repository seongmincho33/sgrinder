import { Link } from 'react-router'
import { AgentStateBadge, useAgentMonitor, useAgents } from '@/entities/agent'
import { MonitorCharts } from '@/entities/monitor'
import { AgentBulkActions, ApproveToggle } from '@/features/agent-control'
import { Alert, Card, Empty } from '@/shared/ui'

const ago = (latest: number) => (v: number) => {
  const s = Math.round(latest - v)
  return s <= 0 ? '지금' : `-${s}s`
}

/** 에이전트 한 대의 정보와 최근 5분 CPU·메모리·네트워크. */
export function AgentMonitor({ id }: { id: string }) {
  const agents = useAgents(3000)
  const mon = useAgentMonitor(id)
  const a = agents.data?.find((x) => x.id === id)
  if (agents.isPending) return <Empty>불러오는 중…</Empty>
  if (!a) return <Alert tone="critical">에이전트 {id} 가 없습니다.</Alert>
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
            <dt>상태</dt>
            <dd>
              <AgentStateBadge state={a.state} />
            </dd>
          </div>
          <div>
            <dt>주소</dt>
            <dd>
              {a.host}:{a.port}
            </dd>
          </div>
          <div>
            <dt>리전</dt>
            <dd>{a.region}</dd>
          </div>
          <div>
            <dt>버전</dt>
            <dd>{a.version}</dd>
          </div>
          <div>
            <dt>실행 중인 테스트</dt>
            <dd>{a.test_id ? <Link to={`/tests/${a.test_id}`}>{a.test_id}</Link> : '-'}</dd>
          </div>
        </dl>
      </Card>
      <Card title="자원 사용량" sub="최근 5분, 2초마다 갱신">
        {a.state === 'offline' && !samples.length ? <Empty>연결이 끊긴 에이전트입니다.</Empty> : <MonitorCharts samples={samples} formatX={ago(last)} />}
      </Card>
    </div>
  )
}
