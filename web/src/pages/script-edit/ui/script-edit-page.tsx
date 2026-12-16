import { Link, useSearchParams } from 'react-router'
import { ScriptWorkbench } from '@/widgets/script-workbench'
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
            <Link to="/scripts">스크립트</Link>
            {folder && (
              <>
                {' / '}
                <Link to={`/scripts?folder=${encodeURIComponent(folder)}`}>{folder}</Link>
              </>
            )}
          </div>
          <h1>{path.split('/').pop() || '스크립트'}</h1>
        </div>
      </div>
      {path ? <ScriptWorkbench key={path} path={path} line={line} /> : <Alert tone="critical">열 스크립트 경로가 없습니다.</Alert>}
    </main>
  )
}
