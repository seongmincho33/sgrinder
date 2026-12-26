import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api'
import { testKeys } from '@/entities/test-run'
import { tr, tx } from '@/shared/i18n'
import { Button, Term } from '@/shared/ui'

/**
 * 이 실행을 같은 스크립트의 기준(baseline)으로 정하거나 풉니다. 스크립트마다 기준은 하나.
 * 다음 실행부터 리포트가 기준과 자동으로 비교됩니다.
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
