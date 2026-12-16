import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { testKeys } from '@/entities/test-run'
import { Button } from '@/shared/ui'

/** 선택한 테스트 삭제. 두 번 눌러야 지움. 실행 중인 테스트는 서버가 거절. */
export function DeleteTestsButton({ ids, onDone }: { ids: string[]; onDone(): void }) {
  const qc = useQueryClient()
  const [armed, setArmed] = useState(false)
  const del = useMutation({
    mutationFn: () => api.deleteTests(ids),
    onSuccess: onDone,
    onSettled: () => qc.invalidateQueries({ queryKey: testKeys.all }),
  })
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  return (
    <span className="toolbar">
      {del.error && <span style={{ color: 'var(--critical-text)', fontSize: 13 }}>{del.error.message}</span>}
      <Button
        size="sm"
        variant={armed ? 'danger' : 'default'}
        disabled={!ids.length || del.isPending}
        onClick={() => (armed ? (setArmed(false), del.mutate()) : setArmed(true))}
      >
        {armed ? `${ids.length}개 정말 삭제` : `선택 삭제${ids.length ? ` (${ids.length})` : ''}`}
      </Button>
    </span>
  )
}
