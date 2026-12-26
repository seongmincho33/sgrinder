import { useSearchParams } from 'react-router'
import { SecurityForm, SecurityHistory } from '@/widgets/security-check'
import { tx } from '@/shared/i18n'

/** Security checks: start one, and find past ones. Separate from load tests */
export function SecurityPage() {
  const [q] = useSearchParams()
  const p = (k: string) => q.get(k) ?? undefined
  return (
    <main className="page">
      <div className="page__head">
        <div>
          <h1>{tx('security.title')}</h1>
          <p className="card__sub">{tx('security.intro')}</p>
        </div>
      </div>
      <SecurityForm key={q.toString()} test={p('test')} address={p('address')} ip={p('ip')} />
      <SecurityHistory />
    </main>
  )
}
