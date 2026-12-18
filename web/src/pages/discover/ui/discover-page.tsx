import { useState } from 'react'
import { Link } from 'react-router'
import { DiscoverySwitch, ScanForm, ScanResults, useDiscoveryOverview } from '@/features/nearby-discovery'
import { API_MODE } from '@/shared/config'
import { Alert, Term } from '@/shared/ui'

/** 에이전트 주변의 HTTP 서버를 찾아 테스트 대상과 스크립트를 추천받는 화면 */
export function DiscoverPage() {
  const overview = useDiscoveryOverview()
  const [picked, setPicked] = useState<string | null>(null)
  const latest = picked ?? overview.data?.scans[0]?.id ?? null
  return (
    <main className="page">
      <div className="page__head">
        <div>
          <div className="page__crumb">
            <Link to="/agents">에이전트</Link>
          </div>
          <h1>
            <Term id="discovery">주변 서버 찾기</Term>
          </h1>
        </div>
        {overview.data?.enabled && <DiscoverySwitch enabled />}
      </div>
      {API_MODE === 'mock' ? (
        <Alert>목업 모드에서는 쓸 수 없습니다. 컨트롤러(sgrinder serve)에 접속해서 여세요.</Alert>
      ) : overview.isPending ? (
        <p>불러오는 중…</p>
      ) : overview.isError ? (
        <Alert tone="critical">{overview.error.message}</Alert>
      ) : !overview.data.enabled ? (
        <DiscoverySwitch enabled={false} />
      ) : (
        <>
          <ScanForm overview={overview.data} onStarted={setPicked} />
          {latest && <ScanResults key={latest} id={latest} />}
          {overview.data.scans.length > 1 && (
            <div className="discovery__history">
              이전 탐색:{' '}
              {overview.data.scans.map((s) => (
                <button key={s.id} type="button" className="chip discovery__net" aria-pressed={s.id === latest} onClick={() => setPicked(s.id)}>
                  {s.cidr} · {new Date(s.started_at_unix_ms).toLocaleTimeString()} · {s.services}개
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </main>
  )
}
