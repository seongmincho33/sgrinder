import { AssistantSettingsForm } from '@/features/assistant-settings'
import { EnvEditor } from '@/features/manage-env'
import { McpConnectCard } from '@/features/mcp-connect'
import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { Card } from '@/shared/ui'

export function SettingsPage() {
  const { hash } = useLocation()
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
  }, [hash])
  return (
    <main className="page page--narrow">
      <div className="page__head">
        <div>
          <h1>설정</h1>
        </div>
      </div>
      <nav className="toolbar settings-toc" aria-label="설정 항목">
        <a href="#env" className="chip">환경 변수·비밀값</a>
        <a href="#assistant" className="chip">AI 도우미</a>
        <a href="#mcp" className="chip">외부 AI 연결 (MCP)</a>
      </nav>
      <h2 id="env" className="section-head">환경 변수·비밀값</h2>
      <EnvEditor />
      <h2 id="assistant" className="section-head">AI 도우미</h2>
      <AssistantSettingsForm />
      <Card title="AI 도우미가 하는 일">
        <ul className="settings-list">
          <li>테스트·에이전트·스크립트를 조회하고, 실행 중인 테스트의 실시간 통계와 리포트를 읽어 해석합니다.</li>
          <li>대상 서버 주소가 들어간 스크립트를 만들고, 검증하고, 부하 테스트를 시작하거나 멈춥니다.</li>
          <li>부하 테스트 용어와 실무 노하우를 설명하고, 처음 해보는 분을 단계별로 안내합니다.</li>
          <li>화면 오른쪽 아래 버튼으로 어느 화면에서나 열 수 있고, 지금 보고 있는 화면과 테스트를 함께 전달합니다.</li>
        </ul>
      </Card>
      <Card title="안전 장치">
        <ul className="settings-list">
          <li>
            스크립트 저장(대상 서버 등록), 스크립트 검증, 테스트 시작처럼 실제 요청을 보내는 작업은 AI 가 혼자 실행하지 못합니다.
            채팅 창에 대상 서버와 규모를 보여 주는 승인 카드가 뜨고, 직접 승인해야 실행됩니다.
          </li>
          <li>승인 카드의 대상 주소와 규모는 AI 가 쓴 글이 아니라 컨트롤러가 실제 스크립트와 설정에서 읽은 값입니다.</li>
          <li>테스트 중지와 조회는 트래픽을 늘리지 않으므로 확인 없이 바로 실행합니다.</li>
          <li>
            <strong>본인이 소유했거나 부하 테스트 허가를 받은 서버에만 부하를 주세요.</strong> 허가 없는 부하 테스트는 서비스 거부
            공격으로 취급될 수 있습니다.
          </li>
        </ul>
      </Card>
      <h2 id="mcp" className="section-head">외부 AI 연결 (MCP)</h2>
      <McpConnectCard />
    </main>
  )
}
