import { useState } from 'react'
import { Alert, Button, Card, Field, Labeled } from '@/shared/ui'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { scriptKeys } from '@/entities/script'
import { scriptTemplate, type ScriptTemplateInput } from '../model/template'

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

/** 경로와 대상 URL(과 헤더, 쿠키, 파라미터, 본문)로 새 스크립트를 만들어 저장. */
export function CreateScriptForm({ folder, onCreated, onCancel }: { folder: string; onCreated(path: string): void; onCancel(): void }) {
  const [name, setName] = useState('')
  const [t, setT] = useState<ScriptTemplateInput>({ url: '', method: 'GET', headers: [], cookies: [], params: [], body: '' })
  const qc = useQueryClient()
  const save = useMutation({
    mutationFn: (v: { path: string; content: string }) => api.saveScript(v.path, v.content, '새 스크립트'),
    onSuccess: () => qc.invalidateQueries({ queryKey: scriptKeys.all }),
  })
  const file = name.trim().replace(/\.lua$/, '')
  const path = `${folder ? `${folder}/` : ''}${file}.lua`
  const submit = () => {
    if (!file) return
    save.mutate({ path, content: scriptTemplate(t) }, { onSuccess: () => onCreated(path) })
  }
  return (
    <Card title="새 스크립트" sub={`저장 위치: ${folder || '/'}`}>
      <div style={{ display: 'grid', gap: 14 }}>
        <div className="form-grid">
          <Field label="파일 이름" value={name} onChange={(e) => setName(e.target.value)} placeholder="checkout" suffix={<span className="card__sub">.lua</span>} autoFocus />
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
        {save.error && <Alert tone="critical">{save.error.message}</Alert>}
        <div className="toolbar" style={{ justifyContent: 'flex-end' }}>
          <Button variant="ghost" onClick={onCancel}>
            취소
          </Button>
          <Button variant="primary" disabled={!file || save.isPending} onClick={submit}>
            만들고 편집
          </Button>
        </div>
      </div>
    </Card>
  )
}
