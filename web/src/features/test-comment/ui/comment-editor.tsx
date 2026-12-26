import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { testKeys } from '@/entities/test-run'
import { tx } from '@/shared/i18n'
import { Button } from '@/shared/ui'

/** Comment kept with the report (nGrinder's Test Comment). */
export function CommentEditor({ id, initial }: { id: string; initial: string }) {
  const qc = useQueryClient()
  const [text, setText] = useState(initial)
  const [saved, setSaved] = useState(initial)
  const save = useMutation({
    mutationFn: () => api.setComment(id, text),
    onSuccess: () => {
      setSaved(text)
      void qc.invalidateQueries({ queryKey: testKeys.detail(id) })
    },
  })
  return (
    <div data-ui-form style={{ display: 'grid', gap: 8 }}>
      <textarea
        className="input"
        data-ui="report-comment"
        rows={3}
        value={text}
        placeholder={tx('testComment.noteWhatTheResultsMean')}
        aria-label={tx('testComment.testComment')}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="toolbar" style={{ justifyContent: 'flex-end' }}>
        {save.error && <span style={{ color: 'var(--critical-text)', fontSize: 13 }}>{save.error.message}</span>}
        {save.isSuccess && text === saved && <span className="card__sub">{tx('testComment.saved')}</span>}
        <Button size="sm" data-ui="report-comment-save" data-ui-press disabled={text === saved || save.isPending} onClick={() => save.mutate()}>{tx('testComment.saveComment')}</Button>
      </div>
    </div>
  )
}
