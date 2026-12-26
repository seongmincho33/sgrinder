import { Link, useSearchParams } from 'react-router'
import { ScriptWorkbench } from '@/widgets/script-workbench'
import { tx } from '@/shared/i18n'
import { Alert } from '@/shared/ui'

export function ScriptEditPage() {
  const [params] = useSearchParams()
  const path = params.get('path') ?? ''
  const line = Number(params.get('line')) || undefined
  const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  return (
    <main className="page">
      <div className="page__head">
        <div>
          <div className="page__crumb">
            <Link to="/scripts">{tx('common.scripts')}</Link>
            {folder && (
              <>
                {' / '}
                <Link to={`/scripts?folder=${encodeURIComponent(folder)}`}>{folder}</Link>
              </>
            )}
          </div>
          <h1>{path.split('/').pop() || tx('common.script')}</h1>
        </div>
      </div>
      {path ? <ScriptWorkbench key={path} path={path} line={line} /> : <Alert tone="critical">{tx('scriptEdit.noScriptPathToOpen')}</Alert>}
    </main>
  )
}
