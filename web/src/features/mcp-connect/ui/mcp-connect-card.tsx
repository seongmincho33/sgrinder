import { useState } from 'react'
import { languageCode, tr, tx } from '@/shared/i18n'
import { API_MODE } from '@/shared/config'
import { Alert, Button, Card, Tabs } from '@/shared/ui'
import { useIssueMcpToken, useMcpSettings, useRevokeMcpToken } from '../model/queries'
import { mcpSnippets } from '../model/snippets'

const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString(languageCode()) : tx('mcpConnect.never'))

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
        {copied ? tx('mcpConnect.copied') : tx('mcpConnect.copy')}
      </Button>
    </div>
  )
}

/** "MCP connection" on the settings screen: issue and revoke the token, and how to connect each client */
export function McpConnectCard() {
  const settings = useMcpSettings()
  const issue = useIssueMcpToken()
  const revoke = useRevokeMcpToken()
  const [token, setToken] = useState<string | null>(null)
  const [client, setClient] = useState('claude-code')

  if (API_MODE === 'mock') {
    return (
      <Card title={tx('mcpConnect.mcpConnection')} className="mcp-connect">
        <Alert>{tx('common.notAvailableInMockMode')}</Alert>
      </Card>
    )
  }
  if (settings.isPending) return <Card title={tx('mcpConnect.mcpConnection')}>{tx('common.loading')}</Card>
  if (settings.isError) return <Alert tone="critical">{tx('mcpConnect.couldntLoadMcpSettings', { message: settings.error.message })}</Alert>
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
      title={tx('mcpConnect.mcpConnection')}
      className="mcp-connect"
      sub={
        s.enabled ? (
          <>{tr('mcpConnect.onTokenLastUsed', { code: <code>sgr_…{s.token_hint}</code>, time: when(s.last_used_at_unix_ms), client: s.last_client && <> ({s.last_client})</> })}</>
        ) : (
          tx('mcpConnect.off')
        )
      }
    >
      <p className="mcp-connect__lead">{tx('mcpConnect.letsExternalAiToolsLike')}</p>
      <ul className="settings-list">
        <li>{tr('mcpConnect.anExternalAiCantRun', { strong: <strong>{tx('mcpConnect.approvalCard')}</strong> })}</li>
        <li>{tx('mcpConnect.readingDataAndStoppingTests')}</li>
      </ul>

      {token && (
        <Alert tone="good">{tr('mcpConnect.hereIsYourNewToken', { copyBlock: <CopyBlock code={token} /> })}</Alert>
      )}

      <div className="mcp-connect__actions">
        {s.enabled ? (
          <>
            <Button disabled={issue.isPending} onClick={doIssue}>{tx('mcpConnect.replaceWithANewToken')}</Button>
            <Button
              variant="danger"
              disabled={revoke.isPending}
              onClick={() => revoke.mutate(undefined, { onSuccess: () => setToken(null) })}
            >{tx('mcpConnect.turnOffMcpRevokeToken')}</Button>
          </>
        ) : (
          <Button variant="primary" disabled={issue.isPending} onClick={doIssue}>{tx('mcpConnect.createAnApiTokenAnd')}</Button>
        )}
      </div>
      {(issue.error || revoke.error) && <Alert tone="critical">{(issue.error ?? revoke.error)?.message}</Alert>}

      <div className="mcp-connect__setup">
        <div className="mcp-connect__label">{tx('mcpConnect.howToConnect')}</div>
        <Tabs
          value={client}
          onChange={setClient}
          items={snippets.map((x) => ({ value: x.id, label: x.label }))}
        />
        <p className="mcp-connect__where">{current.where}</p>
        <CopyBlock code={current.code} />
        <p className="mcp-connect__where">{tr('mcpConnect.theAddressIsTheOne', { code: <code>{url}</code> })}</p>
      </div>

      <ul className="assistant-settings__notes">
        <li>{tx('mcpConnect.onlyAHashOfThe')}</li>
        {!s.persisted && <li>{tx('mcpConnect.theControllerIsRunningWithout')}</li>}
        <li>{tx('mcpConnect.supportedMcpVersionsStreamableHttp', { list: s.protocol_versions.join(', ') })}</li>
      </ul>
    </Card>
  )
}
