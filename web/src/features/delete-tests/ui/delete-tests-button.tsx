import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { testKeys } from '@/entities/test-run'
import { tr, tx } from '@/shared/i18n'
import { Button } from '@/shared/ui'

const UNDO_MS = 6000

/**
 * Deletes the selected tests. It takes two presses, and can be undone for a few seconds after that
 * (they are hidden from the list meanwhile and deleted when the time is up). The server refuses to delete a running test.
 */
export function DeleteTestsButton({
  ids,
  onDone,
  onPending,
}: {
  ids: string[]
  onDone(): void
  /** IDs about to be deleted (while undo is possible). null if none */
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
  // When leaving the screen, delete at once without waiting (the undo bar disappears)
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
