import { Link, useParams, useSearchParams } from 'react-router'
import { patchFromParams, useTest, type TestPatch } from '@/entities/test-run'
import { TestComposer, type TestPreset } from '@/widgets/test-composer'
import { tr, tx } from '@/shared/i18n'
import { Alert, Empty } from '@/shared/ui'

/** 주소의 값은 누구나 만들 수 있으므로 양의 정수만 받고, 나머지는 폼의 검사에 맡김 */
function presetFrom(params: URLSearchParams): TestPreset {
  const int = (k: string) => {
    const v = params.get(k)
    return v && /^[1-9]\d{0,5}$/.test(v) ? Number(v) : undefined
  }
  return { name: params.get('name') ?? undefined, agents: int('agents'), vusers: int('vusers'), duration: params.get('duration') ?? undefined }
}

/** /tests/new?from=<id> 이면 그 테스트 설정을 복제 (nGrinder 의 Clone and Start) */
export function NewTestPage() {
  const [params] = useSearchParams()
  const from = params.get('from')
  const script = params.get('script') ?? undefined
  return (
    <main className="page">
      <div className="page__head">
        <h1>{from ? tx('newTest.cloneTest') : tx('common.newTest')}</h1>
      </div>
      {from ? <FromExisting id={from} patch={patchFromParams(params)} /> : <TestComposer key={params.toString()} script={script} preset={presetFrom(params)} />}
    </main>
  )
}

function FromExisting({ id, patch }: { id: string; patch: TestPatch }) {
  const { data, isPending, error } = useTest(id)
  if (isPending) return <Empty>{tx('common.loading')}</Empty>
  if (error) return <TestComposer />
  return <TestComposer key={id} from={data} patch={patch} />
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
            <Link to="/tests">{tx('common.tests')}</Link> / <Link to={`/tests/${id}`}>{data?.name ?? id}</Link>
          </div>
          <h1>{tx('common.editSettings')}</h1>
        </div>
      </div>
      {isPending ? (
        <Empty>{tx('common.loading')}</Empty>
      ) : error || !data ? (
        <Alert tone="critical">{tx('common.cantFindTest', { id })}</Alert>
      ) : data.status !== 'ready' ? (
        <Alert>{tr('newTest.aTestThatHasAlready', { link: <Link to={`/tests/new?from=${id}`}>{tx('newTest.cloneItToMakeA')}</Link> })}</Alert>
      ) : (
        <TestComposer key={id} edit={data} />
      )}
    </main>
  )
}
