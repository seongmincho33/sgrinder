import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { isActive } from '@/shared/api'
import { ConfigSummary, LogList, StatusBadge, useLiveTest } from '@/entities/test-run'
import { StopTestButton } from '@/features/stop-test'
import { useSecurityOptions } from '@/entities/security'
import { ExportButtons } from '@/features/export-report'
import { LiveDashboard } from '@/widgets/live-dashboard'
import { ReportView } from '@/widgets/report-view'
import { tx } from '@/shared/i18n'
import { Alert, Card, CodeEditor, Empty, Tabs } from '@/shared/ui'
import { FailurePanel, ReadyPanel, ScheduledPanel } from './state-panels'
import './test-detail.css'

type Tab = 'result' | 'config' | 'logs' | 'script'

export function TestDetailPage() {
  const { id = '' } = useParams()
  // Running or scheduling a saved test opens a new live connection (to get the latest state, such as the scheduled time)
  const [gen, setGen] = useState(0)
  return <TestDetail key={`${id}:${gen}`} id={id} onStarted={() => setGen((n) => n + 1)} />
}

function TestDetail({ id, onStarted }: { id: string; onStarted: () => void }) {
  const live = useLiveTest(id)
  const [tab, setTab] = useState<Tab>('result')
  const test = live.test

  if (!test) {
    return (
      <main className="page">
        {live.connection === 'closed' ? <Alert tone="critical">{tx('common.cantFindTest', { id })}</Alert> : <Empty>{tx('common.loading')}</Empty>}
      </main>
    )
  }
  const status = live.status ?? test.status
  const report = live.report
  const full = { ...test, report, logs: live.logs }

  return (
    <main className="page">
      <div className="page__head">
        <div style={{ minWidth: 0 }}>
          <div className="page__crumb">
            <Link to="/tests">{tx('common.tests')}</Link> / {test.id}
          </div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            {test.name} <StatusBadge status={status} />
          </h1>
          {(test.tags.length > 0 || test.description) && (
            <div className="toolbar" style={{ marginTop: 6 }}>
              {test.tags.map((t) => (
                <span key={t} className="chip">
                  {t}
                </span>
              ))}
              {test.description && <span className="card__sub">{test.description}</span>}
            </div>
          )}
        </div>
        <div className="page__actions">
          {status === 'scheduled' && <StopTestButton id={test.id} scheduled />}
          {report && <ExportButtons test={full} />}
          {report && !isActive(status) && <CheckSecurityLink testId={test.id} />}
          {status === 'ready' ? (
            <Link data-ui="test-edit" to={`/tests/${test.id}/edit`} className="btn">{tx('common.editSettings')}</Link>
          ) : (
            <Link data-ui="test-clone" to={`/tests/new?from=${test.id}`} className="btn">{tx('testDetail.cloneAsNewTest')}</Link>
          )}
        </div>
      </div>

      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        items={[
          {
            value: 'result',
            label: report ? tx('testDetail.report') : isActive(status) ? tx('testDetail.live') : status === 'scheduled' || status === 'ready' ? tx('testDetail.overview') : tx('testDetail.results'),
          },
          { value: 'config', label: tx('common.settings') },
          { value: 'logs', label: tx('testDetail.logN', { n: live.logs.length }) },
          { value: 'script', label: tx('common.script') },
        ]}
      />

      {tab === 'config' ? (
        <Card data-ui="test-settings" title={tx('testDetail.testSettings')}>
          <ConfigSummary config={test.config} revision={test.script_revision} />
        </Card>
      ) : tab === 'logs' ? (
        <Card data-ui="test-log" title={tx('common.progressLog')} sub={tx('testDetail.messagesFromTheControllerAnd')}>
          <LogList logs={live.logs} follow={isActive(status)} />
        </Card>
      ) : tab === 'script' ? (
        <Card title={`${test.config.script_path} @r${test.script_revision}`} sub={tx('testDetail.theRevisionThisTestUsed')}>
          <CodeEditor value={test.script} onChange={() => {}} readOnly height="65vh" />
        </Card>
      ) : status === 'failed' && !report?.lost_agents?.length ? (
        <FailurePanel test={test} error={live.error ?? test.error} />
      ) : status === 'canceled' ? (
        <Alert>{tx('testDetail.theScheduleWasCanceledTo')}</Alert>
      ) : status === 'ready' ? (
        <ReadyPanel test={test} onStarted={onStarted} />
      ) : status === 'scheduled' ? (
        <ScheduledPanel test={test} />
      ) : report ? (
        <ReportView test={full} report={report} />
      ) : (
        <LiveDashboard
          live={live}
          series={live.series}
          perRequest={live.perRequest}
          ticks={live.ticks}
          stopButton={<StopTestButton id={test.id} disabled={status === 'stopping'} prominent />}
        />
      )}
    </main>
  )
}

/** To the security check of the server this test was aimed at. Nothing for the practice server */
function CheckSecurityLink({ testId }: { testId: string }) {
  if (!useSecurityOptions(testId).data?.servers.length) return null
  return <Link data-ui="check-security" to={`/security?test=${testId}`} className="btn">{tx('security.start')}</Link>
}
