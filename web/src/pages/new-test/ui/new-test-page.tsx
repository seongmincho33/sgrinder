import { useSearchParams } from 'react-router'
import { useTest } from '@/entities/test-run'
import { TestComposer } from '@/widgets/test-composer'
import { Empty } from '@/shared/ui'

/** /tests/new?from=<id> 이면 그 테스트 설정을 복제 (nGrinder 의 Clone and Start) */
export function NewTestPage() {
  const [params] = useSearchParams()
  const from = params.get('from')
  const script = params.get('script') ?? undefined
  return (
    <main className="page">
      <div className="page__head">
        <h1>{from ? '테스트 복제' : '새 테스트'}</h1>
      </div>
      {from ? <FromExisting id={from} /> : <TestComposer script={script} />}
    </main>
  )
}

function FromExisting({ id }: { id: string }) {
  const { data, isPending, error } = useTest(id)
  if (isPending) return <Empty>불러오는 중…</Empty>
  if (error) return <TestComposer />
  return <TestComposer key={id} from={data} />
}
