import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { testKeys } from '@/entities/test-run'
import { tx } from '@/shared/i18n'
import { Button } from '@/shared/ui'

/**
 * Takes two presses to stop (without the browser's confirm window). After that, no new iterations start,
 * and requests in flight get graceful_stop to finish before they are cut off.
 */
export function StopTestButton({
  id,
  disabled,
  scheduled,
  prominent,
  size,
}: {
  id: string
  disabled?: boolean
  scheduled?: boolean
  /** Emergency button on the running screen: red from the start */
  prominent?: boolean
  size?: 'sm'
}) {
  const qc = useQueryClient()
  const [armed, setArmed] = useState(false)
  const stop = useMutation({
    mutationFn: () => api.stopTest(id),
    onSettled: () => qc.invalidateQueries({ queryKey: testKeys.all }),
  })
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])

  return (
    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
      {stop.error && <span style={{ color: 'var(--critical-text)', fontSize: 13 }}>{stop.error.message}</span>}
      <Button
        variant={armed || prominent ? 'danger' : 'default'}
        className={prominent ? 'stop-btn--prominent' : undefined}
        size={size}
        data-ui={prominent ? 'run-stop' : undefined}
        disabled={disabled || stop.isPending}
        onClick={() => (armed ? (setArmed(false), stop.mutate()) : setArmed(true))}
      >
        {stop.isPending
          ? tx('stopTest.requesting')
          : armed
            ? scheduled
              ? tx('stopTest.reallyCancel')
              : tx('stopTest.clickAgainToStop')
            : scheduled
              ? tx('stopTest.cancelSchedule')
              : prominent
                ? tx('stopTest.stopTest')
                : tx('common.stopTest')}
      </Button>
    </span>
  )
}
