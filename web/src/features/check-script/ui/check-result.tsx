import type { ScriptCheckResult } from '@/shared/api'
import { Alert } from '@/shared/ui'

export function CheckResult({ result, error }: { result?: ScriptCheckResult; error?: Error | null }) {
  if (error) return <Alert tone="critical">검증 요청 실패: {error.message}</Alert>
  if (!result) return null
  if (!result.ok)
    return (
      <Alert tone="critical">
        <div>
          <strong>스크립트 오류</strong>
          <pre>{result.error}</pre>
        </div>
      </Alert>
    )
  const o = result.options
  return (
    <Alert tone="good">
      <span>
        <strong>검증 통과</strong> · vuser {o.vusers}명 · 시간 {o.duration}
        {o.iterations !== null && ` · vuser당 ${o.iterations}회`}
        {o.ramp_up !== '0s' && ` · 램프업 ${o.ramp_up}`}
      </span>
    </Alert>
  )
}
