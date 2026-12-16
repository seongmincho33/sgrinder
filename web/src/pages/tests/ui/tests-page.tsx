import { Link } from 'react-router'
import { TestTable } from '@/widgets/test-table'
import { Card } from '@/shared/ui'

export function TestsPage() {
  return (
    <main className="page">
      <div className="page__head">
        <h1>테스트</h1>
        <Link to="/tests/new" className="btn btn--primary">
          새 테스트
        </Link>
      </div>
      <Card>
        <TestTable />
      </Card>
    </main>
  )
}
