import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { testKeys } from '@/entities/test-run'
import { tr, tx } from '@/shared/i18n'
import { Button } from '@/shared/ui'

const UNDO_MS = 6000

/**
 * 선택한 테스트 삭제. 두 번 눌러야 하고, 누른 뒤에도 몇 초 동안 되돌릴 수 있습니다
 * (그동안 목록에서는 숨기고, 시간이 지나면 실제로 지움). 실행 중인 테스트는 서버가 거절.
 */
export function DeleteTestsButton({
  ids,
  onDone,
  onPending,
}: {
  ids: string[]
  onDone(): void
  /** 지울 예정인 ID (되돌리기 가능한 동안). null 이면 없음 */
  onPending?(ids: string[] | null): void
}) {
  const qc = useQueryClient()
  const [armed, setArmed] = useState(false)
  const [pending, setPending] = useState<string[] | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const del = useMutation({
    mutationFn: (list: string[]) => api.deleteTests(list),
    onSettled: () => {
      setPending(null)
      onPending?.(null)
      void qc.invalidateQueries({ queryKey: testKeys.all })
    },
  })
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  // 화면을 떠나면 기다리지 않고 바로 지움 (되돌리기 창이 사라지므로)
  const pendingRef = useRef(pending)
  useLayoutEffect(() => {
    pendingRef.current = pending
  })
  useEffect(
    () => () => {
      clearTimeout(timer.current)
      if (pendingRef.current) void api.deleteTests(pendingRef.current).finally(() => qc.invalidateQueries({ queryKey: testKeys.all }))
    },
    [qc],
  )

  const schedule = () => {
    const list = ids
    setArmed(false)
    setPending(list)
    onPending?.(list)
    onDone()
    timer.current = setTimeout(() => del.mutate(list), UNDO_MS)
  }
  const undo = () => {
    clearTimeout(timer.current)
    setPending(null)
    onPending?.(null)
  }

  return (
    <span className="toolbar">
      {del.error && <span style={{ color: 'var(--critical-text)', fontSize: 13 }}>{del.error.message}</span>}
      <Button size="sm" data-ui="list-delete" variant={armed ? 'danger' : 'default'} disabled={!ids.length || del.isPending || !!pending} onClick={() => (armed ? schedule() : setArmed(true))}>
        {armed ? tx('common.reallyDelete', { n: ids.length }) : tx('common.deleteSelected', { n: ids.length ? ` (${ids.length})` : '' })}
      </Button>
      {pending && (
        <div className="toast" role="status">{tr('deleteTests.testsDeleted', { n: pending.length, button: <Button size="sm" onClick={undo}>{tx('deleteTests.undo')}</Button> })}</div>
      )}
    </span>
  )
}
