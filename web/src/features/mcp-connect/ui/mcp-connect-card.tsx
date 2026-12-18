import { useState } from 'react'
import { API_MODE } from '@/shared/config'
import { Alert, Button, Card, Tabs } from '@/shared/ui'
import { useIssueMcpToken, useMcpSettings, useRevokeMcpToken } from '../model/queries'
import { mcpSnippets } from '../model/snippets'

const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString() : '없음')

function CopyBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="mcp-connect__code">
      <pre>{code}</pre>
      <Button
        size="sm"
        onClick={() => {
          void navigator.clipboard?.writeText(code).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
        }}
      >
        {copied ? '복사됨' : '복사'}
      </Button>
    </div>
  )
}

/** 설정 화면의 "MCP 연결": 토큰 발급·폐기와 클라이언트별 연결 방법 */
export function McpConnectCard() {
  const settings = useMcpSettings()
  const issue = useIssueMcpToken()
  const revoke = useRevokeMcpToken()
  const [token, setToken] = useState<string | null>(null)
  const [client, setClient] = useState('claude-code')

  if (API_MODE === 'mock') {
    return (
      <Card title="MCP 연결" className="mcp-connect">
        <Alert>목업 모드에서는 쓸 수 없습니다. 컨트롤러(sgrinder serve)에 접속해서 여세요.</Alert>
      </Card>
    )
  }
  if (settings.isPending) return <Card title="MCP 연결">불러오는 중…</Card>
  if (settings.isError) return <Alert tone="critical">MCP 설정을 불러오지 못했습니다: {settings.error.message}</Alert>
  const s = settings.data
  const url = `${location.origin}${s.path}`
  const snippets = mcpSnippets(url, token)
  const current = snippets.find((x) => x.id === client) ?? snippets[0]

  const doIssue = () =>
    issue.mutate(undefined, {
      onSuccess: (r) => setToken(r.token),
    })

  return (
    <Card
      title="MCP 연결"
      className="mcp-connect"
      sub={
        s.enabled ? (
          <>
            켜짐 · 토큰 <code>sgr_…{s.token_hint}</code> · 마지막 사용 {when(s.last_used_at_unix_ms)}
            {s.last_client && <> ({s.last_client})</>}
          </>
        ) : (
          '꺼짐'
        )
      }
    >
      <p className="mcp-connect__lead">
        Claude Code, Claude 데스크톱, Cursor 같은 외부 AI 가 sgrinder 를 직접 다루게 합니다. 편집기에서 "이 API 에 50명 부하 걸어서
        p95 봐줘" 라고 하면 스크립트를 만들고 테스트를 돌려 결과를 읽어 줍니다.
      </p>
      <ul className="settings-list">
        <li>
          부하를 주는 작업(스크립트 저장, 검증, 테스트 시작, 주변 서버 탐색)은 외부 AI 가 혼자 실행하지 못합니다. 이 화면에{' '}
          <strong>승인 카드</strong>가 뜨고, 여기서 승인해야 실행됩니다.
        </li>
        <li>조회와 테스트 중지는 바로 실행됩니다.</li>
      </ul>

      {token && (
        <Alert tone="good">
          새 토큰입니다. 지금만 보여 드리니 아래 설정에 넣거나 안전한 곳에 복사해 두세요.
          <CopyBlock code={token} />
        </Alert>
      )}

      <div className="mcp-connect__actions">
        {s.enabled ? (
          <>
            <Button disabled={issue.isPending} onClick={doIssue}>
              새 토큰으로 바꾸기
            </Button>
            <Button
              variant="danger"
              disabled={revoke.isPending}
              onClick={() => revoke.mutate(undefined, { onSuccess: () => setToken(null) })}
            >
              MCP 끄기 (토큰 폐기)
            </Button>
          </>
        ) : (
          <Button variant="primary" disabled={issue.isPending} onClick={doIssue}>
            API 토큰 발급하고 켜기
          </Button>
        )}
      </div>
      {(issue.error || revoke.error) && <Alert tone="critical">{(issue.error ?? revoke.error)?.message}</Alert>}

      <div className="mcp-connect__setup">
        <div className="mcp-connect__label">연결 방법</div>
        <Tabs
          value={client}
          onChange={setClient}
          items={snippets.map((x) => ({ value: x.id, label: x.label }))}
        />
        <p className="mcp-connect__where">{current.where}</p>
        <CopyBlock code={current.code} />
        <p className="mcp-connect__where">
          주소는 지금 이 화면의 주소(<code>{url}</code>)입니다. SSH 터널로 접속 중이면 터널이 열려 있어야 외부 AI 도 붙을 수
          있습니다.
        </p>
      </div>

      <ul className="assistant-settings__notes">
        <li>토큰은 해시로만 저장되어 발급할 때 한 번만 보입니다. 잃어버리면 새 토큰으로 바꾸세요. 바꾸면 이전 토큰은 바로 막힙니다.</li>
        {!s.persisted && <li>컨트롤러가 --data-dir 없이 실행 중이라 다시 켜면 토큰이 사라집니다.</li>}
        <li>
          지원하는 MCP 버전: {s.protocol_versions.join(', ')} (Streamable HTTP). 컨트롤러 화면 자체에는 아직 로그인이 없으니 믿을 수 있는
          네트워크에서만 여세요.
        </li>
      </ul>
    </Card>
  )
}
