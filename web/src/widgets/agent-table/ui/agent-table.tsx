import { useState } from 'react'
import { Link } from 'react-router'
import { AgentStateBadge, useAgents } from '@/entities/agent'
import { Meter } from '@/entities/monitor'
import { AgentBulkActions, ApproveToggle } from '@/features/agent-control'
import { tr, tx } from '@/shared/i18n'
import { Alert, Empty, Term } from '@/shared/ui'
import { fmtBytes } from '@/shared/lib'

const REFRESH = [1, 3, 5, 10, 30]

/** List of agents: state, address, region, version, CPU and memory, approval, stop and update. */
export function AgentTable() {
  const [refresh, setRefresh] = useState(3)
  const [region, setRegion] = useState('')
  const { data, error, isPending } = useAgents(refresh * 1000)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const regions = [...new Set((data ?? []).map((a) => a.region))].sort()
  const rows = (data ?? []).filter((a) => !region || a.region === region)
  const latestVersion = (data ?? []).map((a) => a.version).sort().at(-1)
  const toggle = (id: string) => {
    const s = new Set(selected)
    if (s.has(id)) s.delete(id)
    else s.add(id)
    setSelected(s)
  }
  if (error) return <Alert tone="critical">{error.message}</Alert>
  if (isPending) return <Empty>{tx('common.loading')}</Empty>
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="toolbar">
        <select className="input" data-ui="agent-region" aria-label={tx('common.region')} value={region} onChange={(e) => setRegion(e.target.value)}>
          <option value="">{tx('agentTable.allRegions')}</option>
          {regions.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        <label className="toolbar card__sub">{tr('agentTable.refreshSelect', { select: <select className="input" data-ui="agent-refresh" value={refresh} onChange={(e) => setRefresh(Number(e.target.value))}>
            {REFRESH.map((s) => (
              <option key={s} value={s}>{tx('common.nS', { n: s })}</option>
            ))}
          </select> })}</label>
        <span className="card__sub">{tx('agentTable.idleRunningATestTotal', { idle: rows.filter((a) => a.state === 'ready' && a.approved).length, busy: rows.filter((a) => a.state === 'busy').length, total: rows.length })}</span>
        <span style={{ marginLeft: 'auto' }}>
          <AgentBulkActions ids={[...selected]} />
        </span>
      </div>
      {!rows.length ? (
        <Empty>{tx('agentTable.noAgentsAreConnectedAgents')}</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>
                  <span className="sr-only">{tx('common.select')}</span>
                </th>
                <th>{tx('common.status')}</th>
                <th>{tx('common.name')}</th>
                <th>IP</th>
                <th className="num">{tx('agentTable.port')}</th>
                <th><Term id="region">{tx('common.region')}</Term></th>
                <th>{tx('common.version')}</th>
                <th><Term id="monitoring">CPU</Term></th>
                <th>{tx('common.memory')}</th>
                <th className="num">{tx('agentTable.networkInOut')}</th>
                <th>{tx('agentTable.test')}</th>
                <th title={tx('agentTable.onlyApprovedAgentsAreUsed')}>{tx('agentTable.approval')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id} data-ui={`agent-row:${a.id}`}>
                  <td>
                    <input type="checkbox" aria-label={tx('common.selectName', { name: a.name })} checked={selected.has(a.id)} onChange={() => toggle(a.id)} />
                  </td>
                  <td>
                    <AgentStateBadge state={a.state} />
                  </td>
                  <td>
                    <Link data-ui={`agent:${a.id}`} to={`/agents/${a.id}`}>{a.name}</Link>
                  </td>
                  <td className="mono nowrap">{a.host}</td>
                  <td className="num">{a.port}</td>
                  <td>{a.region}</td>
                  <td>
                    {a.version}
                    {a.version !== latestVersion && <span className="card__sub">{tx('agentTable.needsUpdate')}</span>}
                  </td>
                  <td>{a.state === 'offline' ? '-' : <Meter pct={a.cpu_pct} label={`${Math.round(a.cpu_pct)}%`} />}</td>
                  <td>
                    {a.state === 'offline' ? '-' : <Meter pct={(a.mem_used_bytes / a.mem_total_bytes) * 100} label={fmtBytes(a.mem_used_bytes)} />}
                  </td>
                  <td className="num">{a.state === 'offline' ? '-' : `${fmtBytes(a.rx_bps)}/s · ${fmtBytes(a.tx_bps)}/s`}</td>
                  <td>{a.test_id ? <Link to={`/tests/${a.test_id}`}>{a.test_id}</Link> : '-'}</td>
                  <td>
                    <ApproveToggle id={a.id} approved={a.approved} name={a.name} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
