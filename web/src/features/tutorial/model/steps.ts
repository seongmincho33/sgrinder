import { matchPath } from 'react-router'
import type { Report, TestConfig } from '@/shared/api'

/** Opening this address from any screen starts the tutorial from the beginning (also used as a link in AI answers) */
export const TUTORIAL_LINK = '/?tutorial=1'

export const STEPS = ['welcome', 'agents', 'script', 'validate', 'start', 'watch', 'report', 'next'] as const
export type StepId = (typeof STEPS)[number]

export const SCRIPT_PATH = 'tutorial/first-test.lua'
/** Seconds the script pauses. Also used to calculate the expected TPS in the report step */
export const THINK_SECS = 1

/** Script that sends requests to the practice server built into the controller. The agent fills in the address when it runs */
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

/** The screen each step needs. null means any screen is fine */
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

/** Whether the current screen is the one for that step. Editing the form can change the query, so only script/path is compared */
export function onStepPage(target: string | null, pathname: string, search: string): boolean {
  if (!target) return true
  const [path, query = ''] = target.split('?')
  if (path !== pathname) return false
  const want = new URLSearchParams(query)
  const have = new URLSearchParams(search)
  return ['script', 'path'].every((k) => !want.has(k) || want.get(k) === have.get(k))
}

/** The id, if this is a /tests/<id> screen */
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
  /** TPS expected by Little's law. Only for tests whose load is set by the number of vusers */
  expected: number | null
}

/** Picks the numbers from the report that the tutorial explains */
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
