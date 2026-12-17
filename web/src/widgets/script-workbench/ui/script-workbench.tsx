import './script-workbench.css'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { TargetHost } from '@/shared/api'
import { useScriptFile, useScriptRevisions } from '@/entities/script'
import { useSaveScript } from '@/features/save-script'
import { useValidateScript, ValidationLog } from '@/features/validate-script'
import { Alert, Button, Card, CodeEditor, Empty, Term } from '@/shared/ui'
import { fmtDateTime } from '@/shared/lib'

/** 스크립트 편집: 리비전 보기, 검증(vuser 1명으로 한 번 실행), 커밋 메시지와 함께 저장. */
export function ScriptWorkbench({ path, line }: { path: string; line?: number }) {
  const [rev, setRev] = useState<number | undefined>()
  const file = useScriptFile(path, rev)
  const revs = useScriptRevisions(path)
  const save = useSaveScript()
  const validate = useValidateScript()
  const [text, setText] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [hosts, setHosts] = useState('')
  const latest = revs.data?.[0]?.revision
  const viewingOld = rev !== undefined && rev !== latest
  const content = text ?? file.data?.content ?? ''
  const dirty = text !== null && text !== file.data?.content

  // 저장 안 한 변경이 있으면 창을 닫을 때 확인
  useEffect(() => {
    if (!dirty) return
    const h = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', h)
    return () => removeEventListener('beforeunload', h)
  }, [dirty])

  const targetHosts: TargetHost[] = hosts
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((h) => {
      const [domain, ip] = h.split(':')
      return { domain, ip: ip ?? null }
    })
  const runValidate = () => validate.mutate({ content, hosts: targetHosts })

  if (file.error) return <Alert tone="critical">{file.error.message}</Alert>
  if (!file.data) return <Empty>불러오는 중…</Empty>
  const isLua = path.endsWith('.lua')

  return (
    <div className="workbench">
      <div style={{ display: 'grid', gap: 12, minWidth: 0 }}>
        {viewingOld && (
          <Alert>
            r{rev} 를 보고 있습니다. 이 내용으로 저장하면 새 리비전으로 되돌립니다.{' '}
            <Button size="sm" variant="ghost" onClick={() => (setRev(undefined), setText(null))}>
              최신으로
            </Button>
          </Alert>
        )}
        <CodeEditor value={content} onChange={setText} onSubmit={isLua ? runValidate : undefined} height="62vh" line={line} />
        <div className="toolbar">
          <input
            className="input"
            style={{ flex: 1, minWidth: 200 }}
            placeholder="커밋 메시지 (예: 로그인 대기 시간 조정)"
            aria-label="커밋 메시지"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
          <Button
            variant="primary"
            disabled={(!dirty && !viewingOld) || save.isPending}
            onClick={() =>
              save.mutate(
                { path, content, message: message || (viewingOld ? `r${rev} 로 되돌림` : '수정') },
                { onSuccess: () => (setText(null), setMessage(''), setRev(undefined)) },
              )
            }
          >
            {save.isPending ? '저장 중…' : '저장'}
          </Button>
        </div>
        {save.error && <Alert tone="critical">{save.error.message}</Alert>}
        {save.isSuccess && !dirty && <Alert tone="good">r{save.data} 로 저장했습니다.</Alert>}
        {isLua && (
          <Card
            title={<Term id="validation">검증</Term>}
            sub="vuser 1명으로 init, run 을 한 번 실행 (Ctrl/⌘ + Enter)"
            actions={
              <Button size="sm" disabled={validate.isPending} onClick={runValidate}>
                {validate.isPending ? '검증 중…' : '검증'}
              </Button>
            }
          >
            <input
              className="input"
              style={{ width: '100%', marginBottom: 8 }}
              placeholder="대상 호스트 (선택, 공백으로 구분, 도메인:IP)"
              aria-label="검증할 때 쓸 대상 호스트"
              value={hosts}
              onChange={(e) => setHosts(e.target.value)}
            />
            <ValidationLog result={validate.data} error={validate.error} />
          </Card>
        )}
      </div>

      <aside style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
        {isLua && (
          <Link className="btn btn--primary" to={`/tests/new?script=${encodeURIComponent(path)}`}>
            이 스크립트로 테스트
          </Link>
        )}
        <Card title={<Term id="revision">리비전</Term>}>
          <ul className="rev-list">
            {(revs.data ?? []).map((r) => (
              <li key={r.revision}>
                <button
                  type="button"
                  aria-current={(rev ?? latest) === r.revision}
                  onClick={() => (setRev(r.revision === latest ? undefined : r.revision), setText(null))}
                >
                  <strong>r{r.revision}</strong> {r.message}
                  <span>{fmtDateTime(r.at_unix_ms)}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      </aside>
    </div>
  )
}
