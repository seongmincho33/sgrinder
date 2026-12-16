import { useState } from 'react'
import { Link } from 'react-router'
import { AgentStateBadge, useAgents } from '@/entities/agent'
import { Meter } from '@/entities/monitor'
import { AgentBulkActions, ApproveToggle } from '@/features/agent-control'
import { Alert, Empty, Term } from '@/shared/ui'
import { fmtBytes } from '@/shared/lib'

const REFRESH = [1, 3, 5, 10, 30]

/** 에이전트 목록: 상태, 주소, 리전, 버전, CPU·메모리, 승인, 중지·업데이트. */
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
  if (isPending) return <Empty>불러오는 중…</Empty>
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="toolbar">
        <select className="input" aria-label="리전" value={region} onChange={(e) => setRegion(e.target.value)}>
          <option value="">모든 리전</option>
          {regions.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        <label className="toolbar card__sub">
          새로고침
          <select className="input" value={refresh} onChange={(e) => setRefresh(Number(e.target.value))}>
            {REFRESH.map((s) => (
              <option key={s} value={s}>
                {s}초
              </option>
            ))}
          </select>
        </label>
        <span className="card__sub">
          대기 {rows.filter((a) => a.state === 'ready' && a.approved).length} · 테스트 중 {rows.filter((a) => a.state === 'busy').length} · 전체 {rows.length}
        </span>
        <span style={{ marginLeft: 'auto' }}>
          <AgentBulkActions ids={[...selected]} />
        </span>
      </div>
      {!rows.length ? (
        <Empty>연결된 에이전트가 없습니다. 에이전트를 띄우면 여기에 나타납니다.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>
                  <span className="sr-only">선택</span>
                </th>
                <th>상태</th>
                <th>이름</th>
                <th>IP</th>
                <th className="num">포트</th>
                <th><Term id="region">리전</Term></th>
                <th>버전</th>
                <th><Term id="monitoring">CPU</Term></th>
                <th>메모리</th>
                <th className="num">네트워크 받음/보냄</th>
                <th>테스트</th>
                <th title="승인한 에이전트만 테스트에 쓰입니다">승인</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td>
                    <input type="checkbox" aria-label={`${a.name} 선택`} checked={selected.has(a.id)} onChange={() => toggle(a.id)} />
                  </td>
                  <td>
                    <AgentStateBadge state={a.state} />
                  </td>
                  <td>
                    <Link to={`/agents/${a.id}`}>{a.name}</Link>
                  </td>
                  <td className="mono">{a.host}</td>
                  <td className="num">{a.port}</td>
                  <td>{a.region}</td>
                  <td>
                    {a.version}
                    {a.version !== latestVersion && <span className="card__sub"> (업데이트 필요)</span>}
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
