import type { ScriptValidation } from '@/shared/api'
import { serverText, tx } from '@/shared/i18n'
import { Alert } from '@/shared/ui'

export function ValidationLog({ result, error }: { result?: ScriptValidation; error?: Error | null }) {
  if (error) return <Alert tone="critical">{tx('validateScript.validationRequestFailed', { message: error.message })}</Alert>
  if (!result) return null
  return (
    <Alert tone={result.ok ? 'good' : 'critical'}>
      <div style={{ minWidth: 0 }}>
        <strong>{result.ok ? tx('validateScript.validationPassed') : tx('validateScript.validationFailed')}</strong>
        {result.options && (
          <span className="card__sub">{tx('validateScript.scriptOptionsVusersDuration', { vusers: result.options.vusers, duration: result.options.duration })}</span>
        )}
        <pre style={{ marginTop: 6 }}>{result.log.map(serverText).join('\n')}</pre>
      </div>
    </Alert>
  )
}
