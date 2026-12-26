import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { testKeys } from '@/entities/test-run'
import { tr, tx } from '@/shared/i18n'
import { Button, Term } from '@/shared/ui'

/**
 * Makes this run the baseline of its script, or removes it. Each script has one baseline.
 * From the next run on, reports are compared with the baseline automatically.
 */
export function BaselineToggle({ id, baseline, size = 'sm' }: { id: string; baseline: boolean; size?: 'sm' }) {
  const qc = useQueryClient()
  const m = useMutation({
    mutationFn: (on: boolean) => api.setBaseline(id, on),
    onSuccess: () => qc.invalidateQueries({ queryKey: testKeys.all }),
  })
  return (
    <Button size={size} data-ui="report-baseline" data-ui-press variant={baseline ? undefined : 'ghost'} disabled={m.isPending} aria-pressed={baseline} onClick={() => m.mutate(!baseline)}>
      {baseline ? <>{tr('setBaseline.termUnset', { term: <Term id="baseline">{tx('setBaseline.baselineRun')}</Term> })}</> : <>{tx('setBaseline.setAsBaselineRun')}</>}
    </Button>
  )
}
