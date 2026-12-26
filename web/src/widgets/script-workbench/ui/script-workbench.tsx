import { tr, tx } from '@/shared/i18n'
import './script-workbench.css'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { TargetHost } from '@/shared/api'
import { useScriptFile, useScriptRevisions } from '@/entities/script'
import { useSaveScript } from '@/features/save-script'
import { useValidateScript, ValidationLog } from '@/features/validate-script'
import { Alert, Button, Card, CodeEditor, Empty, Term } from '@/shared/ui'
import { fmtDateTime } from '@/shared/lib'

/** Script editing: view revisions, validate (run once with 1 vuser), and save with a commit message. */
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

  // Ask before closing the window if there are unsaved changes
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
  if (!file.data) return <Empty>{tx('common.loading')}</Empty>
  const isLua = path.endsWith('.lua')

  return (
    <div className="workbench" data-ui-form>
      <div style={{ display: 'grid', gap: 12, minWidth: 0 }}>
        {viewingOld && (
          <Alert>{tr('scriptWorkbench.youreViewingRSavingThis', { rev, button: <Button size="sm" variant="ghost" onClick={() => (setRev(undefined), setText(null))}>{tx('scriptWorkbench.goToLatest')}</Button> })}</Alert>
        )}
        <CodeEditor value={content} onChange={setText} onSubmit={isLua ? runValidate : undefined} height="62vh" line={line} data-ui="script-editor" aria-label={path} />
        <div className="toolbar">
          <input
            className="input"
            style={{ flex: 1, minWidth: 200 }}
            placeholder={tx('scriptWorkbench.commitMessageForExampleAdjust')}
            data-ui="script-message"
            aria-label={tx('scriptWorkbench.commitMessage')}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
          <Button
            variant="primary"
            data-ui="script-save"
            disabled={(!dirty && !viewingOld) || save.isPending}
            onClick={() =>
              save.mutate(
                { path, content, message: message || (viewingOld ? tx('scriptWorkbench.restoreR', { rev }) : tx('scriptWorkbench.edit')) },
                { onSuccess: () => (setText(null), setMessage(''), setRev(undefined)) },
              )
            }
          >
            {save.isPending ? tx('scriptWorkbench.saving') : tx('common.save')}
          </Button>
        </div>
        {save.error && <Alert tone="critical">{save.error.message}</Alert>}
        {save.isSuccess && !dirty && <Alert tone="good">{tx('scriptWorkbench.savedAsR', { rev: save.data })}</Alert>}
        {isLua && (
          <Card
            title={<Term id="validation">{tx('scriptWorkbench.validation')}</Term>}
            sub={tx('scriptWorkbench.runsInitAndRunOnce')}
            actions={
              <Button size="sm" data-ui="script-validate" disabled={validate.isPending} onClick={runValidate}>
                {validate.isPending ? tx('common.validating') : tx('scriptWorkbench.validate')}
              </Button>
            }
          >
            <input
              className="input"
              style={{ width: '100%', marginBottom: 8 }}
              placeholder={tx('scriptWorkbench.targetHostsOptionalSeparatedBy')}
              data-ui="script-hosts"
              aria-label={tx('scriptWorkbench.targetHostsToUseFor')}
              value={hosts}
              onChange={(e) => setHosts(e.target.value)}
            />
            <ValidationLog result={validate.data} error={validate.error} />
          </Card>
        )}
      </div>

      <aside style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
        {isLua && (
          <Link className="btn btn--primary" data-ui="script-test" to={`/tests/new?script=${encodeURIComponent(path)}`}>{tx('scriptWorkbench.testWithThisScript')}</Link>
        )}
        <Card data-ui="script-revisions" title={<Term id="revision">{tx('scriptWorkbench.revisions')}</Term>}>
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
