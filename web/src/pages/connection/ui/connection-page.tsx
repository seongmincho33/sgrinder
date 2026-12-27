import { useSearchParams } from 'react-router'
import { ConnectionForm, ConnectionHistory } from '@/widgets/connection-check'
import { tx } from '@/shared/i18n'

/** Connection checks: start one, and find past ones. Separate from load tests */
export function ConnectionPage() {
  const [q] = useSearchParams()
  return (
    <main className="page">
      <div className="page__head">
        <div>
          <h1>{tx('conn.title')}</h1>
          <p className="card__sub">{tx('conn.intro')}</p>
        </div>
      </div>
      <ConnectionForm key={q.toString()} given={Object.fromEntries(q)} />
      <ConnectionHistory />
    </main>
  )
}
