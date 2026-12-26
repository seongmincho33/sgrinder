import { matchPath } from 'react-router'
import type { Report, TestConfig } from '@/shared/api'

/** 어느 화면에서든 이 주소로 가면 튜토리얼이 처음부터 시작됨 (AI 답변 속 링크로도 씀) */
export const TUTORIAL_LINK = '/?tutorial=1'

export const STEPS = ['welcome', 'agents', 'script', 'validate', 'start', 'watch', 'report', 'next'] as const
export type StepId = (typeof STEPS)[number]

export const SCRIPT_PATH = 'tutorial/first-test.lua'
/** 스크립트가 쉬는 시간(초). 리포트 단계에서 예상 TPS 를 계산할 때도 씀 */
export const THINK_SECS = 1

/** 컨트롤러에 내장된 연습용 서버로 요청을 보내는 스크립트. 주소는 에이전트가 실행할 때 채워 줌 */
export function practiceScript(comments: { url: string; run: string; check: string; sleep: string }): string {
  return `-- ${comments.url}
local URL = env.SGRINDER_PRACTICE_URL

-- ${comments.run}
function run(vu)
  local res = http.get(URL .. "/products", { name = "products" })
  check(res.status == 200, "products 200")  -- ${comments.check}
  sleep(${THINK_SECS})  -- ${comments.sleep}
end
`
}

/** 단계마다 있어야 할 화면. null 이면 어디서든 괜찮음 */
export function stepPath(step: StepId, testId: string | null, testName: string): string | null {
  switch (step) {
    case 'agents':
      return '/agents'
    case 'validate':
      return `/scripts/edit?path=${encodeURIComponent(SCRIPT_PATH)}`
    case 'start':
      return `/tests/new?${new URLSearchParams({ script: SCRIPT_PATH, name: testName, agents: '1', vusers: '5', duration: '30s' })}`
    case 'watch':
    case 'report':
      return testId ? `/tests/${testId}` : null
    default:
      return null
  }
}

/** 지금 화면이 그 단계의 화면인지. 폼을 고치면 달라질 수 있는 쿼리는 script/path 만 비교 */
export function onStepPage(target: string | null, pathname: string, search: string): boolean {
  if (!target) return true
  const [path, query = ''] = target.split('?')
  if (path !== pathname) return false
  const want = new URLSearchParams(query)
  const have = new URLSearchParams(search)
  return ['script', 'path'].every((k) => !want.has(k) || want.get(k) === have.get(k))
}

/** /tests/<id> 화면이면 그 id */
export function testIdFromPath(pathname: string): string | null {
  const id = matchPath('/tests/:id', pathname)?.params.id
  return id && id !== 'new' ? id : null
}

export type Outcome = 'good' | 'some-errors' | 'all-failed'

export interface Reading {
  outcome: Outcome
  requests: number
  errors: number
  tps: number
  p95: number
  vusers: number
  /** 리틀의 법칙으로 예상한 TPS. vuser 수로 부하를 정한 테스트에서만 */
  expected: number | null
}

/** 리포트에서 튜토리얼이 설명할 숫자를 뽑음 */
export function readReport(r: Report, c: TestConfig): Reading {
  const { count, errors, mean_ms, p95_ms } = r.total
  const vusers = c.agents * c.vusers_per_agent
  const outcome: Outcome = count === 0 || errors * 2 >= count ? 'all-failed' : errors > 0 ? 'some-errors' : 'good'
  return {
    outcome,
    requests: count,
    errors,
    tps: r.rps,
    p95: p95_ms,
    vusers,
    expected: c.load_model === 'rate' ? null : vusers / (THINK_SECS + mean_ms / 1000),
  }
}
