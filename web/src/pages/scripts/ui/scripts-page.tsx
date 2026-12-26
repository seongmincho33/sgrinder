import { useSearchParams } from 'react-router'
import { ScriptBrowser } from '@/widgets/script-browser'
import { tx } from '@/shared/i18n'
import { Card } from '@/shared/ui'

export function ScriptsPage() {
  const [params, setParams] = useSearchParams()
  const folder = params.get('folder') ?? ''
  return (
    <main className="page">
      <div className="page__head">
        <h1>{tx('common.scripts')}</h1>
      </div>
      <Card>
        <ScriptBrowser folder={folder} onFolder={(f) => setParams(f ? { folder: f } : {})} />
      </Card>
    </main>
  )
}
