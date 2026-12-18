import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { discoveryApi, type DiscoveryOverview, type ScanPlan } from '@/shared/api'
import { Alert, Button, Card, Checkbox, Field, Labeled, Term } from '@/shared/ui'
import { checkCidr, parsePorts } from '../model/ports'
import { useStartScan } from '../model/queries'

/** 에이전트와 대역을 고르고, 범위를 확인받은 뒤 탐색을 시작합니다 */
export function ScanForm({ overview, onStarted }: { overview: DiscoveryOverview; onStarted(id: string): void }) {
  const agents = overview.agents
  const [agentId, setAgentId] = useState(() => agents.find((a) => a.supported && a.allowed && a.state === 'ready')?.id ?? agents[0]?.id ?? '')
  const agent = agents.find((a) => a.id === agentId)
  const suggestFor = (id: string) =>
    agents.find((a) => a.id === id)?.networks.find((n) => n.private && !n.container)?.suggested ?? ''
  const [cidr, setCidr] = useState(() => suggestFor(agentId))
  const [ports, setPorts] = useState(overview.default_ports.join(', '))
  const [plan, setPlan] = useState<ScanPlan | null>(null)
  const [authorized, setAuthorized] = useState(false)

  const cidrErr = cidr.trim() ? checkCidr(cidr) : null
  const parsed = parsePorts(ports)
  const portsErr = parsed.bad ? `포트가 아닙니다: ${parsed.bad}` : parsed.ports.length > 16 ? '포트는 16개까지' : null
  const input = { agent_id: agentId || undefined, cidr: cidr.trim() || undefined, ports: parsed.ports }
  const check = useMutation({ mutationFn: discoveryApi.plan, onSuccess: (p) => { setPlan(p); setAuthorized(false) } })
  const start = useStartScan()

  if (!agents.length) {
    return <Alert>연결된 에이전트가 없습니다. 에이전트를 먼저 띄우세요.</Alert>
  }
  const onlyContainer = !!agent && agent.networks.length > 0 && agent.networks.every((n) => n.container || !n.private)

  return (
    <Card title="탐색 범위" sub="에이전트가 있는 네트워크 안에서만 찾습니다">
      <div className="discovery__form">
        <Labeled label="에이전트">
          <select className="input" value={agentId} onChange={(e) => { setAgentId(e.target.value); setCidr(suggestFor(e.target.value)); setPlan(null) }}>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.host}){!a.supported ? ' · 업데이트 필요' : !a.allowed ? ' · 탐색 거절' : a.state !== 'ready' ? ' · 사용 중' : ''}
              </option>
            ))}
          </select>
        </Labeled>
        {agent && !agent.supported && (
          <Alert>이 에이전트는 주변 탐색을 지원하지 않는 이전 버전입니다. 에이전트를 새 이미지로 업데이트하세요.</Alert>
        )}
        {agent && agent.supported && !agent.allowed && (
          <Alert>이 에이전트는 --no-discovery (SGRINDER_NO_DISCOVERY) 로 실행되어 탐색을 거절합니다.</Alert>
        )}
        {agent && agent.networks.length > 0 && (
          <div className="discovery__nets">
            <span className="discovery__nets-label">에이전트 네트워크</span>
            {agent.networks.map((n) => (
              <button
                key={n.iface + n.addr}
                type="button"
                className="chip discovery__net"
                disabled={!n.private}
                title={n.container ? '컨테이너 내부 네트워크라 다른 서버가 보이지 않을 수 있습니다' : '이 대역으로 정하기'}
                onClick={() => { setCidr(n.suggested); setPlan(null) }}
              >
                {n.iface} {n.addr} → {n.suggested}
                {n.container && ' (컨테이너)'}
              </button>
            ))}
          </div>
        )}
        {onlyContainer && (
          <Alert>
            에이전트가 Docker 같은 컨테이너 안에서 돌고 있어 서버의 실제 사설 대역이 보이지 않습니다. 서버의 사설 대역(예: NCP·AWS
            서브넷 10.0.1.0/24)을 직접 넣으세요. 컨테이너 안에서도 그 대역으로 나가는 요청은 됩니다.
          </Alert>
        )}
        <Field
          label={<Term id="cidr">대역</Term>}
          placeholder="10.0.1.0/24"
          value={cidr}
          spellCheck={false}
          onChange={(e) => { setCidr(e.target.value); setPlan(null) }}
          error={cidrErr ?? undefined}
          hint="사설 대역, /22 (1024개)보다 좁게"
        />
        <Field
          label="포트"
          value={ports}
          spellCheck={false}
          onChange={(e) => { setPorts(e.target.value); setPlan(null) }}
          error={portsErr ?? undefined}
          hint="쉼표로 구분, 16개까지"
        />
      </div>
      {!plan && (
        <div className="discovery__actions">
          <Button
            variant="primary"
            disabled={!!cidrErr || !!portsErr || !cidr.trim() || check.isPending}
            onClick={() => check.mutate(input)}
          >
            범위 확인
          </Button>
        </div>
      )}
      {check.error && !plan && <Alert tone="critical">{check.error.message}</Alert>}
      {plan && (
        <div className="confirm-card discovery__confirm" role="group" aria-label="탐색 확인">
          <div className="confirm-card__head">
            <span className="confirm-card__badge">확인 필요</span>
            <strong>주변 서버 탐색: {plan.cidr}</strong>
          </div>
          <dl className="confirm-card__details">
            <div><dt>에이전트</dt><dd>{plan.agent_name}</dd></div>
            <div><dt>범위</dt><dd>주소 {plan.hosts}개 × 포트 {plan.ports.length}개 ({plan.ports.join(', ')})</dd></div>
            <div><dt>속도</dt><dd>연결 시도 초당 {plan.rate}회 · 포트 확인 약 {plan.estimated_secs}초</dd></div>
            <div><dt>보내는 것</dt><dd>열린 포트마다 GET 요청 15개 안팎 (/, 헬스 체크, OpenAPI 문서)</dd></div>
          </dl>
          <Checkbox
            checked={authorized}
            onChange={setAuthorized}
            label="이 대역은 내가 관리하는 네트워크이거나, 확인해도 된다는 허가를 받았습니다"
          />
          <div className="confirm-card__actions">
            <Button
              variant="primary"
              size="sm"
              disabled={!authorized || start.isPending}
              onClick={() => start.mutate(input, { onSuccess: (s) => { setPlan(null); onStarted(s.id) } })}
            >
              탐색 시작
            </Button>
            <Button size="sm" onClick={() => setPlan(null)}>
              취소
            </Button>
          </div>
          {start.error && <Alert tone="critical">{start.error.message}</Alert>}
        </div>
      )}
    </Card>
  )
}
