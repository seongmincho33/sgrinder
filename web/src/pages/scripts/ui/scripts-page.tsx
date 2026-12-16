import { useSearchParams } from 'react-router'
import { ScriptBrowser } from '@/widgets/script-browser'
import { Card, Term } from '@/shared/ui'

export function ScriptsPage() {
  const [params, setParams] = useSearchParams()
  const folder = params.get('folder') ?? ''
  return (
    <main className="page">
      <div className="page__head">
        <h1>
          <Term id="script">스크립트</Term>
        </h1>
      </div>
      <Card>
        <ScriptBrowser folder={folder} onFolder={(f) => setParams(f ? { folder: f } : {})} />
      </Card>
    </main>
  )
}
