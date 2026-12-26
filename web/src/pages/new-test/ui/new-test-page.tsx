import { Link, useParams, useSearchParams } from 'react-router'
import { patchFromParams, useTest, type TestPatch } from '@/entities/test-run'
import { TestComposer, type TestPreset } from '@/widgets/test-composer'
import { tr, tx } from '@/shared/i18n'
import { Alert, Empty } from '@/shared/ui'

/** Anyone can make up values in an address, so accept only positive integers and leave the rest to the form's checks */
function presetFrom(params: URLSearchParams): TestPreset {
  const int = (k: string) => {
    const v = params.get(k)
    return v && /^[1-9]\d{0,5}$/.test(v) ? Number(v) : undefined
  }
  return { name: params.get('name') ?? undefined, agents: int('agents'), vusers: int('vusers'), duration: params.get('duration') ?? undefined }
}

/** /tests/new?from=<id> copies that test's settings (nGrinder's Clone and Start) */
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

/** /tests/:id/edit: edit a test that was only saved (ready) */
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
