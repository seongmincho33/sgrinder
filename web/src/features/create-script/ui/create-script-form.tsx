import { useState } from 'react'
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
          <input className="input" style={{ flex: 1 }} placeholder="이름" aria-label={`${label} 이름`} value={k} onChange={(e) => onChange(value.map((p, j) => (j === i ? [e.target.value, p[1]] : p)))} />
          <input className="input" style={{ flex: 2 }} placeholder="값" aria-label={`${label} 값`} value={v} onChange={(e) => onChange(value.map((p, j) => (j === i ? [p[0], e.target.value] : p)))} />
          <Button variant="ghost" aria-label="삭제" onClick={() => onChange(value.filter((_, j) => j !== i))}>
            ✕
          </Button>
        </div>
      ))}
      <div>
        <Button size="sm" onClick={() => onChange([...value, ['', '']])}>
          + 추가
        </Button>
      </div>
    </div>
  )
}

/**
 * 새 스크립트 만들기. 세 가지 출발점:
 * URL 하나(nGrinder 방식), 개발자도구에서 복사한 curl, 브라우저에서 녹화한 HAR 파일.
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
    mutationFn: (v: { path: string; content: string }) => api.saveScript(v.path, v.content, '새 스크립트'),
    onSuccess: () => qc.invalidateQueries({ queryKey: scriptKeys.all }),
  })
  const hostList = har ? safe(() => harHosts(har.text)) : null
  let imported: { result?: ImportResult; error?: string } = {}
  if (mode === 'curl' && curl.trim()) imported = safe(() => ({ result: parseCurl(curl) })) ?? {}
  if (mode === 'har' && har) imported = safe(() => ({ result: parseHar(har.text, { hosts, skipStatic, keepThinkTime: think }) })) ?? {}
  // 이름을 안 적으면 첫 요청 주소에서 지어 줌 (/v1/orders → orders)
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
    // 요청이 가장 많은 호스트(대개 테스트할 API)를 미리 골라 둠
    setHosts(hs && 'length' in hs && hs.length ? [hs[0].host] : [])
    if (!name) setName(f.name.replace(/\.har$/i, '').replace(/[^\w-]+/g, '-'))
  }
  return (
    <Card title="새 스크립트" sub={`저장 위치: ${folder || '/'}`}>
      <div style={{ display: 'grid', gap: 14 }}>
        <div className="toolbar" role="tablist" aria-label="어디서 시작할까요">
          {([
            ['url', 'URL 하나로'],
            ['curl', 'curl 붙여넣기'],
            ['har', 'HAR 파일 (브라우저 녹화)'],
          ] as const).map(([m, label]) => (
            <button key={m} type="button" role="tab" className="chip" aria-selected={mode === m} aria-pressed={mode === m} onClick={() => setMode(m)}>
              {label}
            </button>
          ))}
        </div>
        <Field label="파일 이름" value={name} onChange={(e) => setName(e.target.value)} placeholder={suggested || 'checkout'} suffix={<span className="card__sub">.lua</span>} hint={!name.trim() && suggested ? `비워 두면 ${suggested}.lua 로 저장합니다` : undefined} autoFocus />

        {mode === 'curl' && (
          <Labeled
            label="curl 명령"
            hint="브라우저 개발자도구 → 네트워크 → 요청 우클릭 → Copy → Copy as cURL (bash). 여러 개를 이어 붙이면 순서대로 보냅니다."
            error={imported.error}
          >
            <textarea
              className="input mono"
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
            <Labeled label="HAR 파일" hint="개발자도구 → 네트워크 → 시나리오대로 클릭 → 목록 우클릭 → Save all as HAR. 파일은 이 브라우저에서만 읽고 서버로 보내지 않습니다.">
              <input className="input" type="file" accept=".har,application/json" onChange={(e) => loadHar(e.target.files?.[0])} />
            </Labeled>
            {hostList && 'error' in hostList ? (
              <Alert tone="critical">{hostList.error}</Alert>
            ) : hostList && hostList.length > 0 ? (
              <fieldset className="fieldset">
                <legend className="field__label">테스트할 서버</legend>
                <div className="toolbar">
                  {hostList.map((h) => (
                    <label key={h.host} className="checkbox">
                      <input
                        type="checkbox"
                        checked={hosts.includes(h.host)}
                        onChange={(e) => setHosts(e.target.checked ? [...hosts, h.host] : hosts.filter((x) => x !== h.host))}
                      />
                      {h.host} <span className="card__sub">{h.count}개</span>
                    </label>
                  ))}
                </div>
                <div className="toolbar" style={{ marginTop: 8 }}>
                  <label className="checkbox">
                    <input type="checkbox" checked={skipStatic} onChange={(e) => setSkipStatic(e.target.checked)} />
                    이미지·CSS·JS·폰트 빼기
                  </label>
                  <label className="checkbox">
                    <input type="checkbox" checked={think} onChange={(e) => setThink(e.target.checked)} />
                    사용자가 머문 시간을 sleep 으로 남기기
                  </label>
                </div>
              </fieldset>
            ) : null}
            {imported.error && <Alert tone="critical">{imported.error}</Alert>}
          </div>
        )}

        {mode !== 'url' && imported.result && (
          <div className="import-preview">
            <span className="field__label">만들 요청 {imported.result.requests.length}개</span>
            <ol>
              {imported.result.requests.slice(0, 30).map((r, i) => (
                <li key={i}>
                  {r.thinkSecs ? <span className="card__sub">{r.thinkSecs}초 쉬고 · </span> : null}
                  <code>{requestName(r.method, r.url)}</code>
                </li>
              ))}
            </ol>
            {imported.result.requests.length > 30 && <p className="card__sub">… 외 {imported.result.requests.length - 30}개</p>}
            {imported.result.notes.map((n) => (
              <p key={n} className="field__hint" style={{ margin: 0 }}>{n}</p>
            ))}
          </div>
        )}

        {mode === 'url' && (
        <>
        <div className="form-grid">
          <Labeled label="메서드">
            <select className="input" value={t.method} onChange={(e) => setT({ ...t, method: e.target.value as ScriptTemplateInput['method'] })}>
              {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </Labeled>
        </div>
        <Field label="테스트할 URL" value={t.url} onChange={(e) => setT({ ...t, url: e.target.value })} placeholder="https://api.example.com/orders" />
        <details className="advanced">
          <summary>헤더, 쿠키, 파라미터, 본문</summary>
          <div style={{ display: 'grid', gap: 14 }}>
            <PairsEditor label="헤더" value={t.headers} onChange={(headers) => setT({ ...t, headers })} />
            <PairsEditor label="쿠키" value={t.cookies} onChange={(cookies) => setT({ ...t, cookies })} />
            <PairsEditor label="쿼리 파라미터" value={t.params} onChange={(params) => setT({ ...t, params })} />
            <Labeled label="요청 본문">
              <textarea className="input" rows={4} value={t.body} onChange={(e) => setT({ ...t, body: e.target.value })} placeholder='{"id": 1}' />
            </Labeled>
          </div>
        </details>
        </>
        )}
        {save.error && <Alert tone="critical">{save.error.message}</Alert>}
        <div className="toolbar" style={{ justifyContent: 'flex-end' }}>
          <Button variant="ghost" onClick={onCancel}>
            취소
          </Button>
          <Button variant="primary" disabled={!file || !content || save.isPending} onClick={submit}>
            만들고 편집
          </Button>
        </div>
      </div>
    </Card>
  )
}

/** 파싱 에러를 화면에 보여줄 메시지로 */
function safe<T>(f: () => T): T | { error: string } {
  try {
    return f()
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}
