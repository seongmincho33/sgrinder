import { useMutation } from '@tanstack/react-query'
import { Fragment, useState } from 'react'
import { useNavigate } from 'react-router'
import { api, discoveryApi, type DiscoveredService, type Scan } from '@/shared/api'
import { Alert, Button, Card, Empty, Term } from '@/shared/ui'
import { useScan } from '../model/queries'

const STATUS: Record<string, string> = { running: '탐색 중', done: '끝남', failed: '실패', cancelled: '취소됨' }

function Progress({ s }: { s: Scan }) {
  const pct = s.total ? Math.min(100, Math.round((s.done / s.total) * 100)) : 0
  const label = s.phase === 'http' ? `열린 포트 ${s.total}개의 응답 읽는 중` : `포트 확인 중 (열린 포트 ${s.open}개)`
  return (
    <div className="discovery__progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="discovery__bar"><span style={{ width: `${pct}%` }} /></div>
      <span>
        {label} · {s.done}/{s.total}
      </span>
    </div>
  )
}

function ServiceDetail({ svc }: { svc: DiscoveredService }) {
  const nav = useNavigate()
  const r = svc.recommendation
  const make = useMutation({
    mutationFn: async () => {
      await api.saveScript(r.script_path, r.script!, `주변 서버 탐색 추천: ${svc.base_url}`)
      return r.script_path
    },
    onSuccess: (path) => nav(`/tests/new?script=${encodeURIComponent(path)}`),
  })
  return (
    <div className="discovery__detail">
      <p>{r.reason}</p>
      {svc.openapi && (
        <details>
          <summary>
            <Term id="openapi">OpenAPI</Term> 문서 {svc.openapi.source} · {svc.openapi.title ?? '제목 없음'} · 엔드포인트 {svc.openapi.total_endpoints}개
          </summary>
          <ul className="discovery__endpoints">
            {svc.openapi.endpoints.slice(0, 60).map((e) => (
              <li key={e.method + e.path}>
                <code>{e.method} {e.path}</code>
                {e.summary && <span> {e.summary}</span>}
                {e.needs_input && <span className="chip chip--tag">입력 필요</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {r.script ? (
        <>
          <details>
            <summary>추천 스크립트 보기 ({r.script_path})</summary>
            <pre className="discovery__script">{r.script}</pre>
          </details>
          <div className="discovery__actions">
            <Button variant="primary" size="sm" disabled={make.isPending} onClick={() => make.mutate()}>
              이 스크립트로 테스트 만들기
            </Button>
            <span className="discovery__hint">스크립트를 저장하고 새 테스트 화면으로 갑니다. 실행 전에 대상과 규모를 다시 확인해요.</span>
          </div>
          {make.error && <Alert tone="critical">{make.error.message}</Alert>}
        </>
      ) : null}
    </div>
  )
}

export function ScanResults({ id }: { id: string }) {
  const scan = useScan(id)
  const [open, setOpen] = useState<string | null>(null)
  const cancel = useMutation({ mutationFn: () => discoveryApi.cancel(id), onSuccess: () => void scan.refetch() })
  if (scan.isPending) return <Card title="탐색 결과">불러오는 중…</Card>
  if (scan.isError) return <Alert tone="critical">{scan.error.message}</Alert>
  const s = scan.data
  const http = s.services.filter((x) => x.base_url)
  const other = s.services.length - http.length
  return (
    <Card
      title={`탐색 결과 · ${s.cidr}`}
      sub={`${STATUS[s.status] ?? s.status} · ${new Date(s.started_at_unix_ms).toLocaleString()} · HTTP 서버 ${http.length}개${other ? `, HTTP 아닌 포트 ${other}개` : ''}`}
      actions={
        s.status === 'running' ? (
          <Button size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
            멈추기
          </Button>
        ) : undefined
      }
    >
      {s.status === 'running' && <Progress s={s} />}
      {s.error && <Alert tone="critical">{s.error}</Alert>}
      {s.services.length === 0 ? (
        <Empty>{s.status === 'running' ? '아직 찾은 서버가 없습니다' : '응답하는 서버를 찾지 못했습니다. 대역이나 포트를 바꿔 보세요'}</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table discovery__table">
            <thead>
              <tr>
                <th>주소</th>
                <th>무엇인지</th>
                <th>첫 화면</th>
                <th>헬스 체크</th>
                <th>추천</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {s.services.map((svc) => {
                const key = `${svc.host}:${svc.port}`
                const r = svc.recommendation
                return (
                  <Fragment key={key}>
                    <tr>
                      <td className="mono">
                        {svc.base_url || key}
                        {svc.is_self && <span className="chip chip--tag">에이전트 자신</span>}
                      </td>
                      <td>
                        {svc.openapi?.title ?? svc.title ?? svc.server ?? '-'}
                        {svc.server && (svc.openapi?.title || svc.title) && <div className="discovery__sub">{svc.server}</div>}
                      </td>
                      <td>{svc.status ?? (svc.error ? '응답 없음' : '-')}{svc.latency_ms != null && <span className="discovery__sub"> · {svc.latency_ms}ms</span>}</td>
                      <td className="mono">{svc.health.map((h) => h.path).join(' ') || '-'}</td>
                      <td>
                        <span className="chip">{r.kind}</span>
                      </td>
                      <td>
                        {svc.base_url && (
                          <Button size="sm" variant="ghost" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
                            {open === key ? '접기' : '자세히'}
                          </Button>
                        )}
                      </td>
                    </tr>
                    {open === key && (
                      <tr className="discovery__detail-row">
                        <td colSpan={6}>
                          <ServiceDetail svc={svc} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="discovery__hint">찾은 서버라도 부하 테스트 허가가 있는 곳에만 테스트하세요. 운영 중인 서비스는 담당자와 시간을 정하고 작은 규모부터 시작하세요.</p>
    </Card>
  )
}
