import { useMutation } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { api, type DiscoveredService } from '@/shared/api'
import { serverText, tr, tx } from '@/shared/i18n'
import { Alert, Button, Card, Term } from '@/shared/ui'
import { FlawList } from './flaw-list'
import { HintList } from './hint-list'
import { LayerStack } from './layer-stack'

/** What is behind one open port, and the way from there to a test. The person decides whether to take it. */
export function ServerDetail({ svc, flawsDate, onAsk }: { svc: DiscoveredService; flawsDate: string; onAsk(text: string): void }) {
  const nav = useNavigate()
  const r = svc.recommendation
  const make = useMutation({
    mutationFn: async () => {
      await api.saveScript(r.script_path, r.script!, tx('nearbyDiscovery.suggestedByNearbyServerScan', { url: svc.base_url }))
      return r.script_path
    },
    onSuccess: (path) => nav(`/tests/new?script=${encodeURIComponent(path)}`),
  })
  return (
    <Card title={<code>{svc.base_url || `${svc.host}:${svc.port}`}</code>} sub={serverText(r.kind)} data-ui="nearby-server">
      <div className="discovery__split">
        <LayerStack svc={svc} />
        <div className="discovery__detail">
          <div className="discovery__suggest">
            {r.script && <h3>{tx('nearbyMap.testThisServer')}</h3>}
            <p>{serverText(r.reason)}</p>
            {svc.openapi && (
              <details>
                <summary>{tr('nearbyDiscovery.documentEndpoints', { term: <Term id="openapi">OpenAPI</Term>, source: svc.openapi.source, title: svc.openapi.title ?? tx('nearbyDiscovery.untitled'), n: svc.openapi.total_endpoints })}</summary>
                <ul className="discovery__endpoints">
                  {svc.openapi.endpoints.slice(0, 60).map((e) => (
                    <li key={e.method + e.path}>
                      <code>{e.method} {e.path}</code>
                      {e.summary && <span> {e.summary}</span>}
                      {e.needs_input && <span className="chip chip--tag">{tx('nearbyDiscovery.inputNeeded')}</span>}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {r.script && (
              <>
                <details>
                  <summary>{tx('nearbyDiscovery.viewSuggestedScript', { path: r.script_path })}</summary>
                  <pre className="discovery__script">{r.script}</pre>
                </details>
                <div className="discovery__actions">
                  <Button variant="primary" data-ui="nearby-create-test" disabled={make.isPending} onClick={() => make.mutate()}>{tx('nearbyDiscovery.createATestWithThis')}</Button>
                </div>
                <p className="discovery__hint">{tx('nearbyDiscovery.savesTheScriptAndOpens')} {tx('nearbyDiscovery.onlyTestServersYouHave')}</p>
                {make.error && <Alert tone="critical">{make.error.message}</Alert>}
              </>
            )}
          </div>
          {svc.base_url && <FlawList svc={svc} date={flawsDate} />}
          <HintList svc={svc} onAsk={onAsk} />
        </div>
      </div>
    </Card>
  )
}
