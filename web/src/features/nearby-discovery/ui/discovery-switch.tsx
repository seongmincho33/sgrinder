import { Alert, Button, Card } from '@/shared/ui'
import { useSetDiscoveryEnabled } from '../model/queries'

/** 기본으로 꺼져 있는 탐색 기능을 켜고 끕니다 */
export function DiscoverySwitch({ enabled }: { enabled: boolean }) {
  const set = useSetDiscoveryEnabled()
  if (enabled) {
    return (
      <div className="discovery__switch">
        <span className="chip">탐색 켜짐</span>
        <Button size="sm" variant="ghost" disabled={set.isPending} onClick={() => set.mutate(false)}>
          끄기
        </Button>
      </div>
    )
  }
  return (
    <Card title="주변 서버 탐색이 꺼져 있습니다">
      <ul className="settings-list">
        <li>켜면 에이전트가 자기 사설 네트워크에서 웹 포트(80, 443, 8080 등)를 초당 50회 정도로 천천히 확인하고, 응답하는 서버의 첫 화면·헬스 체크·OpenAPI 문서를 읽어 테스트 대상과 스크립트를 추천합니다.</li>
        <li>클라우드 API 를 쓰지 않아 AWS, GCP, NCP 어디서든 같게 동작하고, 같은 대역 안이라 외부로 나가는 트래픽도 없습니다.</li>
        <li>켜도 저절로 탐색하지 않습니다. 탐색할 때마다 대역과 포트를 보여 드리고 확인을 받습니다.</li>
      </ul>
      <Alert>
        보안 장비(IDS, 클라우드 보안 그룹 로그)가 포트 확인을 공격으로 볼 수 있습니다. 회사나 팀 네트워크라면 관리자에게 먼저 알리세요.
      </Alert>
      <div className="discovery__actions">
        <Button variant="primary" disabled={set.isPending} onClick={() => set.mutate(true)}>
          주변 서버 탐색 켜기
        </Button>
      </div>
      {set.error && <Alert tone="critical">{set.error.message}</Alert>}
    </Card>
  )
}
