import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { testKeys } from '@/entities/test-run'
import { Button } from '@/shared/ui'

/** 리포트에 남기는 코멘트 (nGrinder 의 Test Comment). */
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
    <div style={{ display: 'grid', gap: 8 }}>
      <textarea
        className="input"
        rows={3}
        value={text}
        placeholder="결과 해석, 다음에 바꿀 점 등을 남겨 두세요"
        aria-label="테스트 코멘트"
        onChange={(e) => setText(e.target.value)}
      />
      <div className="toolbar" style={{ justifyContent: 'flex-end' }}>
        {save.error && <span style={{ color: 'var(--critical-text)', fontSize: 13 }}>{save.error.message}</span>}
        {save.isSuccess && text === saved && <span className="card__sub">저장됨</span>}
        <Button size="sm" disabled={text === saved || save.isPending} onClick={() => save.mutate()}>
          코멘트 저장
        </Button>
      </div>
    </div>
  )
}
