import { tx } from '@/shared/i18n'
import { Button } from '@/shared/ui'
import { useRunTest } from '../model/use-start-test'

/** Run a saved test right away (in list rows and so on) */
export function RunTestButton({ id, label = tx('startTest.run'), size, onStarted }: { id: string; label?: string; size?: 'sm'; onStarted?: () => void }) {
  const run = useRunTest()
  return (
    <Button
      size={size}
      variant="primary"
      disabled={run.isPending}
      title={run.error?.message}
      onClick={() => run.mutate({ id }, { onSuccess: () => onStarted?.() })}
    >
      {run.isPending ? tx('common.starting') : label}
    </Button>
  )
}
