import { Link, useNavigate } from 'react-router'
import { askAssistant } from '@/features/assistant-chat'
import { askText, dismissNotice, findingText, showFinding, useNotices, type Notice } from '@/features/run-insights'
import { tx } from '@/shared/i18n'
import { usePointers } from '@/shared/screen'
import { Button } from '@/shared/ui'

/** Latest first, so as not to cover too much of the page. Closing one shows the next */
const MAX_SHOWN = 2

/** What the assistant says first. Shown above the button when closed, and above the conversation when open. */
export function NoticeStack({ viewing }: { viewing?: string }) {
  const notices = useNotices()
  // Hidden for a moment while pointing at the screen, so as not to cover it
  const pointing = usePointers().length > 0
  return (
    <div className="assistant-notices" role="status" aria-label={tx('insight.notices')}>
      {(pointing ? [] : notices.slice(-MAX_SHOWN)).map((n) => (
        <NoticeCard key={n.key} notice={n} viewing={viewing === n.testId} />
      ))}
    </div>
  )
}

function NoticeCard({ notice: n, viewing }: { notice: Notice; viewing: boolean }) {
  const nav = useNavigate()
  const close = () => dismissNotice(n.key)
  const t = n.kind === 'finding' ? findingText(n.finding) : null
  const title =
    t?.title ??
    (n.kind === 'failed'
      ? tx('insight.failed')
      : n.kind === 'finished' && n.goalsMet !== null
        ? n.goalsMet
          ? tx('insight.finishedMet')
          : tx('insight.finishedMissed')
        : tx('insight.finished'))
  return (
    <section className="assistant-notice">
      <div className="assistant-notice__head">
        <span>
          {viewing ? '' : `${n.testName} · `}
          {t ? t.time : tx('insight.justNow')}
        </span>
        <button type="button" className="assistant-notice__close" onClick={close} aria-label={tx('common.close')}>✕</button>
      </div>
      <strong>{title}</strong>
      {t?.details.slice(0, 2).map((d) => <p key={d}>{d}</p>)}
      {n.kind === 'finished' && <p>{n.findings ? tx('insight.finishedFindings', { n: n.findings }) : tx('insight.finishedClean')}</p>}
      <div className="assistant-notice__actions">
        {n.kind === 'finding' ? (
          <>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                close()
                void showFinding(n.testId, n.finding)
              }}
            >
              {tx('insight.showOnChart')}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                close()
                if (!viewing) void nav(`/tests/${n.testId}`)
                askAssistant({ testId: n.testId, text: askText(n.finding) })
              }}
            >
              {tx('insight.askAi')}
            </Button>
          </>
        ) : (
          <Link className="btn btn--primary btn--sm" to={`/tests/${n.testId}`} onClick={close}>{n.kind === 'failed' ? tx('insight.openFailed') : tx('insight.openReport')}</Link>
        )}
      </div>
    </section>
  )
}
