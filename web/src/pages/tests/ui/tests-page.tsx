import { TestTable } from '@/widgets/test-table'
import { tx } from '@/shared/i18n'
import { Card } from '@/shared/ui'

/** "New test" exists only once, as the main button on the right of the header (shortcut N) */
export function TestsPage() {
  return (
    <main className="page">
      <div className="page__head">
        <h1>{tx('common.tests')}</h1>
      </div>
      <Card>
        <TestTable />
      </Card>
    </main>
  )
}
