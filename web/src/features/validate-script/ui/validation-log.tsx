import type { ScriptValidation } from '@/shared/api'
import { Alert } from '@/shared/ui'

export function ValidationLog({ result, error }: { result?: ScriptValidation; error?: Error | null }) {
  if (error) return <Alert tone="critical">검증 요청 실패: {error.message}</Alert>
  if (!result) return null
  return (
    <Alert tone={result.ok ? 'good' : 'critical'}>
      <div style={{ minWidth: 0 }}>
        <strong>{result.ok ? '검증 통과' : '검증 실패'}</strong>
        {result.options && (
          <span className="card__sub">
            {' '}
            · 스크립트 options: vuser {result.options.vusers}명, 시간 {result.options.duration}
          </span>
        )}
        <pre style={{ marginTop: 6 }}>{result.log.join('\n')}</pre>
      </div>
    </Alert>
  )
}
