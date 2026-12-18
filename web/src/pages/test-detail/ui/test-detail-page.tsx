import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { isActive } from '@/shared/api'
import { ConfigSummary, LogList, StatusBadge, useLiveTest } from '@/entities/test-run'
import { StopTestButton } from '@/features/stop-test'
import { ExportButtons } from '@/features/export-report'
import { LiveDashboard } from '@/widgets/live-dashboard'
import { ReportView } from '@/widgets/report-view'
import { Alert, Card, CodeEditor, Empty, Tabs } from '@/shared/ui'
import { FailurePanel, ReadyPanel, ScheduledPanel } from './state-panels'
import './test-detail.css'

type Tab = 'result' | 'config' | 'logs' | 'script'

export function TestDetailPage() {
  const { id = '' } = useParams()
  // 저장만 한 테스트를 실행/예약하면 실시간 연결을 새로 엶 (예약 시각 등 최신 상태를 받음)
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
        {live.connection === 'closed' ? <Alert tone="critical">테스트 {id} 를 찾을 수 없습니다.</Alert> : <Empty>불러오는 중…</Empty>}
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
            <Link to="/tests">테스트</Link> / {test.id}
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
          {status === 'ready' ? (
            <Link to={`/tests/${test.id}/edit`} className="btn">
              설정 편집
            </Link>
          ) : (
            <Link to={`/tests/new?from=${test.id}`} className="btn">
              복제해서 새 테스트
            </Link>
          )}
        </div>
      </div>

      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        items={[
          {
            value: 'result',
            label: report ? '리포트' : isActive(status) ? '실시간' : status === 'scheduled' || status === 'ready' ? '개요' : '결과',
          },
          { value: 'config', label: '설정' },
          { value: 'logs', label: `로그 (${live.logs.length})` },
          { value: 'script', label: '스크립트' },
        ]}
      />

      {tab === 'config' ? (
        <Card title="테스트 설정">
          <ConfigSummary config={test.config} revision={test.script_revision} />
        </Card>
      ) : tab === 'logs' ? (
        <Card title="진행 로그" sub="컨트롤러와 에이전트 메시지">
          <LogList logs={live.logs} follow={isActive(status)} />
        </Card>
      ) : tab === 'script' ? (
        <Card title={`${test.config.script_path} @r${test.script_revision}`} sub="이 테스트에 쓴 리비전">
          <CodeEditor value={test.script} onChange={() => {}} readOnly height="65vh" />
        </Card>
      ) : status === 'failed' ? (
        <FailurePanel test={test} error={live.error ?? test.error} />
      ) : status === 'canceled' ? (
        <Alert>예약이 취소되었습니다. 같은 설정으로 다시 하려면 오른쪽 위 "복제해서 새 테스트"를 누르세요.</Alert>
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
          stopButton={<StopTestButton id={test.id} disabled={status === 'stopping'} prominent />}
        />
      )}
    </main>
  )
}
