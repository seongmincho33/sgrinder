import { useSearchParams } from 'react-router'
import { useTest } from '@/entities/test-run'
import { TestComposer } from '@/widgets/test-composer'
import { Empty } from '@/shared/ui'

/** /tests/new?from=<id> 이면 그 테스트의 스크립트로 다시 실행 */
export function NewTestPage() {
  const [params] = useSearchParams()
  const from = params.get('from')
  return (
    <main className="page page--narrow">
      <div className="page__head">
        <h1>{from ? '다시 실행' : '새 테스트'}</h1>
      </div>
      {from ? <FromExisting id={from} /> : <TestComposer />}
    </main>
  )
}

function FromExisting({ id }: { id: string }) {
  const { data, isPending, error } = useTest(id)
  if (isPending) return <Empty>불러오는 중…</Empty>
  if (error) return <TestComposer />
  return <TestComposer key={id} initial={{ name: data.name, script: data.script }} />
}
