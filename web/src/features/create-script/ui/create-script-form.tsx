import { useState } from 'react'
import { tr, tx } from '@/shared/i18n'
import { Alert, Button, Card, Field, Labeled } from '@/shared/ui'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { scriptKeys } from '@/entities/script'
import { scriptTemplate, type ScriptTemplateInput } from '../model/template'
import './create-script.css'
import { harHosts, parseCurl, parseHar, requestName, toLuaScript, type ImportResult } from '../model/import'

type Mode = 'url' | 'curl' | 'har'

type Pairs = [string, string][]

function PairsEditor({ label, value, onChange }: { label: string; value: Pairs; onChange(v: Pairs): void }) {
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <span className="field__label">{label}</span>
      {value.map(([k, v], i) => (
        <div key={i} style={{ display: 'flex', gap: 6 }}>
          <input className="input" style={{ flex: 1 }} placeholder={tx('common.name')} aria-label={tx('createScript.labelName', { label })} value={k} onChange={(e) => onChange(value.map((p, j) => (j === i ? [e.target.value, p[1]] : p)))} />
          <input className="input" style={{ flex: 2 }} placeholder={tx('createScript.value')} aria-label={tx('createScript.labelValue', { label })} value={v} onChange={(e) => onChange(value.map((p, j) => (j === i ? [p[0], e.target.value] : p)))} />
          <Button variant="ghost" aria-label={tx('common.delete')} onClick={() => onChange(value.filter((_, j) => j !== i))}>
            ✕
          </Button>
        </div>
      ))}
      <div>
        <Button size="sm" onClick={() => onChange([...value, ['', '']])}>{tx('createScript.add')}</Button>
      </div>
    </div>
  )
}

/**
 * Create a script. Three starting points:
 * a single URL (as in nGrinder), a curl command copied from the developer tools, or a HAR file recorded in the browser.
 */
function suggestName(url: string | undefined): string {
  if (!url) return ''
  try {
    const u = new URL(url)
    const seg = u.pathname.split('/').filter((x) => x && !/^\d+$/.test(x) && !/^v\d+$/.test(x)).pop()
    return (seg ?? u.hostname.split('.')[0]).replace(/[^\w-]+/g, '-').slice(0, 40)
  } catch {
    return ''
  }
}

export function CreateScriptForm({ folder, onCreated, onCancel }: { folder: string; onCreated(path: string): void; onCancel(): void }) {
  const [name, setName] = useState('')
  const [mode, setMode] = useState<Mode>('url')
  const [t, setT] = useState<ScriptTemplateInput>({ url: '', method: 'GET', headers: [], cookies: [], params: [], body: '' })
  const [curl, setCurl] = useState('')
  const [har, setHar] = useState<{ file: string; text: string } | null>(null)
  const [hosts, setHosts] = useState<string[]>([])
  const [skipStatic, setSkipStatic] = useState(true)
  const [think, setThink] = useState(true)
  const qc = useQueryClient()
  const save = useMutation({
    mutationFn: (v: { path: string; content: string }) => api.saveScript(v.path, v.content, tx('common.newScript')),
    onSuccess: () => qc.invalidateQueries({ queryKey: scriptKeys.all }),
  })
  const hostList = har ? safe(() => harHosts(har.text)) : null
  let imported: { result?: ImportResult; error?: string } = {}
  if (mode === 'curl' && curl.trim()) imported = safe(() => ({ result: parseCurl(curl) })) ?? {}
  if (mode === 'har' && har) imported = safe(() => ({ result: parseHar(har.text, { hosts, skipStatic, keepThinkTime: think }) })) ?? {}
  // Without a name, make one from the address of the first request (/v1/orders → orders)
  const suggested = suggestName(mode === 'url' ? t.url : imported.result?.requests[0]?.url)
  const file = (name.trim() || suggested).replace(/\.lua$/, '')
  const path = `${folder ? `${folder}/` : ''}${file}.lua`
  const content =
    mode === 'url' ? scriptTemplate(t) : imported.result ? toLuaScript(imported.result.requests, mode === 'curl' ? 'curl' : har?.file ?? 'HAR') : null
  const submit = () => {
    if (!file || !content) return
    save.mutate({ path, content }, { onSuccess: () => onCreated(path) })
  }
  const loadHar = async (f: File | undefined) => {
    if (!f) return
    const text = await f.text()
    setHar({ file: f.name, text })
    const hs = safe(() => harHosts(text))
    // Preselect the host with the most requests (usually the API to test)
    setHosts(hs && 'length' in hs && hs.length ? [hs[0].host] : [])
    if (!name) setName(f.name.replace(/\.har$/i, '').replace(/[^\w-]+/g, '-'))
  }
  return (
    <Card title={tx('common.newScript')} sub={tx('createScript.locationFolder', { folder: folder || '/' })}>
      <div data-ui-form style={{ display: 'grid', gap: 14 }}>
        <div className="toolbar" role="tablist" aria-label={tx('createScript.whereToStart')}>
          {([
            ['url', tx('createScript.fromOneUrl')],
            ['curl', tx('createScript.pasteCurl')],
            ['har', tx('createScript.harFileBrowserRecording')],
          ] as const).map(([m, label]) => (
            <button key={m} type="button" role="tab" data-ui={`new-script-from-${m}`} data-ui-press className="chip" aria-selected={mode === m} aria-pressed={mode === m} onClick={() => setMode(m)}>
              {label}
            </button>
          ))}
        </div>
        <Field data-ui="new-script-name" label={tx('createScript.fileName')} value={name} onChange={(e) => setName(e.target.value)} placeholder={suggested || 'checkout'} suffix={<span className="card__sub">.lua</span>} hint={!name.trim() && suggested ? tx('createScript.leaveEmptyToSaveAs', { name: suggested }) : undefined} autoFocus />

        {mode === 'curl' && (
          <Labeled
            label={tx('createScript.curlCommand')}
            hint={tx('createScript.browserDeveloperToolsNetworkRight')}
            error={imported.error}
          >
            <textarea
              className="input mono"
              data-ui="new-script-curl"
              data-ui-secret
              rows={7}
              value={curl}
              onChange={(e) => setCurl(e.target.value)}
              placeholder={"curl 'https://api.example.com/orders' \\\n  -H 'content-type: application/json' \\\n  --data-raw '{\"sku\":\"A-1\"}'"}
              aria-invalid={!!imported.error}
            />
          </Labeled>
        )}

        {mode === 'har' && (
          <div style={{ display: 'grid', gap: 10 }}>
            <Labeled label={tx('createScript.harFile')} hint={tx('createScript.developerToolsNetworkClickThrough')}>
              <input className="input" type="file" accept=".har,application/json" onChange={(e) => loadHar(e.target.files?.[0])} />
            </Labeled>
            {hostList && 'error' in hostList ? (
              <Alert tone="critical">{hostList.error}</Alert>
            ) : hostList && hostList.length > 0 ? (
              <fieldset className="fieldset">
                <legend className="field__label">{tx('createScript.serverToTest')}</legend>
                <div className="toolbar">
                  {hostList.map((h) => (
                    <label key={h.host} className="checkbox">
                      <input
                        type="checkbox"
                        checked={hosts.includes(h.host)}
                        onChange={(e) => setHosts(e.target.checked ? [...hosts, h.host] : hosts.filter((x) => x !== h.host))}
                      />
                      {h.host} <span className="card__sub">{tx('common.n', { n: h.count })}</span>
                    </label>
                  ))}
                </div>
                <div className="toolbar" style={{ marginTop: 8 }}>
                  <label className="checkbox">{tr('createScript.leaveOutImagesCssJs', { input: <input type="checkbox" checked={skipStatic} onChange={(e) => setSkipStatic(e.target.checked)} /> })}</label>
                  <label className="checkbox">{tr('createScript.keepTheTimeTheUser', { input: <input type="checkbox" checked={think} onChange={(e) => setThink(e.target.checked)} /> })}</label>
                </div>
              </fieldset>
            ) : null}
            {imported.error && <Alert tone="critical">{imported.error}</Alert>}
          </div>
        )}

        {mode !== 'url' && imported.result && (
          <div className="import-preview">
            <span className="field__label">{tx('createScript.requestsToCreate', { n: imported.result.requests.length })}</span>
            <ol>
              {imported.result.requests.slice(0, 30).map((r, i) => (
                <li key={i}>
                  {r.thinkSecs ? <span className="card__sub">{tx('createScript.waitS', { secs: r.thinkSecs })}</span> : null}
                  <code>{requestName(r.method, r.url)}</code>
                </li>
              ))}
            </ol>
            {imported.result.requests.length > 30 && <p className="card__sub">{tx('createScript.andMore', { n: imported.result.requests.length - 30 })}</p>}
            {imported.result.notes.map((n) => (
              <p key={n} className="field__hint" style={{ margin: 0 }}>{n}</p>
            ))}
          </div>
        )}

        {mode === 'url' && (
        <>
        <div className="form-grid">
          <Labeled label={tx('createScript.method')}>
            <select className="input" data-ui="new-script-method" value={t.method} onChange={(e) => setT({ ...t, method: e.target.value as ScriptTemplateInput['method'] })}>
              {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </Labeled>
        </div>
        <Field data-ui="new-script-url" label={tx('createScript.urlToTest')} value={t.url} onChange={(e) => setT({ ...t, url: e.target.value })} placeholder="https://api.example.com/orders" />
        <details className="advanced">
          <summary>{tx('createScript.headersCookiesParametersBody')}</summary>
          <div style={{ display: 'grid', gap: 14 }}>
            <PairsEditor label={tx('createScript.header')} value={t.headers} onChange={(headers) => setT({ ...t, headers })} />
            <PairsEditor label={tx('createScript.cookie')} value={t.cookies} onChange={(cookies) => setT({ ...t, cookies })} />
            <PairsEditor label={tx('createScript.queryParameter')} value={t.params} onChange={(params) => setT({ ...t, params })} />
            <Labeled label={tx('createScript.requestBody')}>
              <textarea className="input" rows={4} value={t.body} onChange={(e) => setT({ ...t, body: e.target.value })} placeholder='{"id": 1}' />
            </Labeled>
          </div>
        </details>
        </>
        )}
        {save.error && <Alert tone="critical">{save.error.message}</Alert>}
        <div className="toolbar" style={{ justifyContent: 'flex-end' }}>
          <Button variant="ghost" data-ui="new-script-cancel" data-ui-press onClick={onCancel}>{tx('common.cancel')}</Button>
          <Button variant="primary" data-ui="new-script-create" disabled={!file || !content || save.isPending} onClick={submit}>{tx('createScript.createAndEdit')}</Button>
        </div>
      </div>
    </Card>
  )
}

/** Turns a parsing error into a message for the screen */
function safe<T>(f: () => T): T | { error: string } {
  try {
    return f()
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}
