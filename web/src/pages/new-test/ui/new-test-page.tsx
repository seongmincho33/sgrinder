import { Link, useParams, useSearchParams } from 'react-router'
import { useTest } from '@/entities/test-run'
import { TestComposer } from '@/widgets/test-composer'
import { Alert, Empty } from '@/shared/ui'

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

/** /tests/:id/edit — 저장만 해 둔(준비됨) 테스트 고치기 */
export function EditTestPage() {
  const { id = '' } = useParams()
  const { data, isPending, error } = useTest(id)
  return (
    <main className="page">
      <div className="page__head">
        <div>
          <div className="page__crumb">
            <Link to="/tests">테스트</Link> / <Link to={`/tests/${id}`}>{data?.name ?? id}</Link>
          </div>
          <h1>설정 편집</h1>
        </div>
      </div>
      {isPending ? (
        <Empty>불러오는 중…</Empty>
      ) : error || !data ? (
        <Alert tone="critical">테스트 {id} 를 찾을 수 없습니다.</Alert>
      ) : data.status !== 'ready' ? (
        <Alert>이미 실행한 테스트는 고칠 수 없습니다. <Link to={`/tests/new?from=${id}`}>복제해서 새로 만드세요</Link>.</Alert>
      ) : (
        <TestComposer key={id} edit={data} />
      )}
    </main>
  )
}
