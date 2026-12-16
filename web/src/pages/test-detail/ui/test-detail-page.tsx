import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { isActive } from '@/shared/api'
import { StatusBadge, useLiveTest } from '@/entities/test-run'
import { StopTestButton } from '@/features/stop-test'
import { ExportButtons } from '@/features/export-report'
import { LiveDashboard } from '@/widgets/live-dashboard'
import { ReportView } from '@/widgets/report-view'
import { Alert, CodeEditor, Empty, Tabs } from '@/shared/ui'

type Tab = 'result' | 'script'

export function TestDetailPage() {
  const { id = '' } = useParams()
  const live = useLiveTest(id)
  const [tab, setTab] = useState<Tab>('result')
  const test = live.test

  if (!test) {
    return (
      <main className="page">
        {live.connection === 'closed' ? <Alert tone="critical">테스트 {id} 를 찾을 수 없습니다.</Alert> : <Empty>불러오는 중…</Empty>}
      </main>
    )
  }
  const status = live.status ?? test.status
  const report = live.report

  return (
    <main className="page">
      <div className="page__head">
        <div style={{ minWidth: 0 }}>
          <div className="page__crumb">
            <Link to="/">테스트</Link> / {test.id}
          </div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            {test.name} <StatusBadge status={status} />
          </h1>
        </div>
        <div className="page__actions">
          {isActive(status) && <StopTestButton id={test.id} disabled={status === 'stopping'} />}
          {report && <ExportButtons test={{ ...test, report }} />}
          {!isActive(status) && (
            <Link to={`/tests/new?from=${test.id}`} className="btn">
              다시 실행
            </Link>
          )}
        </div>
      </div>

      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        items={[
          { value: 'result', label: isActive(status) ? '실시간' : '리포트' },
          { value: 'script', label: '스크립트' },
        ]}
      />

      {tab === 'script' ? (
        <CodeEditor value={test.script} onChange={() => {}} readOnly height="70vh" />
      ) : status === 'failed' ? (
        <Alert tone="critical">
          <div>
            <strong>테스트를 시작하지 못했습니다</strong>
            <pre>{live.error ?? test.error}</pre>
          </div>
        </Alert>
      ) : report ? (
        <ReportView report={report} testId={test.id} />
      ) : (
        <LiveDashboard live={live} series={live.series} />
      )}
    </main>
  )
}
