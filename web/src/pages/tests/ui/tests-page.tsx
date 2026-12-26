import { TestTable } from '@/widgets/test-table'
import { tx } from '@/shared/i18n'
import { Card } from '@/shared/ui'

/** "새 테스트" 는 헤더 오른쪽의 기본 버튼(단축키 N) 하나로만 둔다 */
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
