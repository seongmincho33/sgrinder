import type { TestConfig } from '@/shared/api'
import { tx } from '@/shared/i18n'

const DUR = /^\s*(\d+(\.\d+)?\s*(ms|s|m|h)\s*)+$|^\s*\d+(\.\d+)?\s*$/

export const isDuration = (s: string) => DUR.test(s)

/** Error message for each field. Empty means it passed. */
export function validateConfig(c: TestConfig, availableAgents: number | null): Partial<Record<string, string>> {
  const e: Record<string, string> = {}
  if (!c.script_path) e.script = tx('common.chooseAScript')
  if (!Number.isInteger(c.agents) || c.agents < 1) e.agents = tx('configureTest.mustBe1OrMore')
  else if (availableAgents !== null && c.agents > availableAgents) e.agents = tx('configureTest.agentsAvailable', { n: availableAgents })
  if (!Number.isInteger(c.vusers_per_agent) || c.vusers_per_agent < 1) e.vusers = tx('configureTest.mustBe1OrMore')
  if (c.threshold === 'duration' && !isDuration(c.duration)) e.duration = tx('configureTest.forExample30s10m1h30m')
  if (c.threshold === 'iterations' && (!c.iterations || c.iterations < 1)) e.iterations = tx('configureTest.mustBe1OrMore')
  if (c.ramp_up.enabled) {
    if (c.ramp_up.step < 1) e.rampStep = tx('configureTest.mustBe1OrMore')
    if (c.ramp_up.initial < 0) e.rampInitial = tx('configureTest.mustBe0OrMore')
    if (!isDuration(c.ramp_up.interval)) e.rampInterval = tx('configureTest.forExample10s')
    if (!isDuration(c.ramp_up.initial_sleep)) e.rampSleep = tx('configureTest.forExample0s')
  }
  if (c.sampling_interval < 1) e.sampling = tx('configureTest.mustBe1SecondOr')
  if (c.ignore_samples < 0) e.ignore = tx('configureTest.mustBe0OrMore')
  for (const h of c.target_hosts) {
    if (!h.domain.trim()) e.hosts = tx('configureTest.oneOfTheRowsHas')
    else if (!/^[a-z0-9._-]+$/i.test(h.domain.trim())) e.hosts = tx('configureTest.enterOnlyTheDomain', { domain: h.domain })
    else if (!h.ip || !/^[\d.:a-fA-F]+$/.test(h.ip.trim())) e.hosts = tx('configureTest.notAValidIpAddress', { domain: h.domain })
  }
  const bad = (v: number | null | undefined) => v != null && (!Number.isFinite(v) || v < 0)
  if (bad(c.slo?.max_error_rate_pct)) e.sloErr = tx('configureTest.mustBeANumber0')
  else if ((c.slo?.max_error_rate_pct ?? 0) > 100) e.sloErr = tx('configureTest.mustBe100OrLess')
  if (bad(c.slo?.max_p95_ms)) e.sloP95 = tx('configureTest.mustBeANumber0')
  if (bad(c.slo?.min_tps)) e.sloTps = tx('configureTest.mustBeANumber0')
  if (c.load_model === 'rate') {
    if (c.rate == null || !Number.isFinite(c.rate) || c.rate <= 0) e.rate = tx('configureTest.mustBeANumberAbove')
  }
  if (c.slo?.abort_on_breach) {
    const w = c.slo.abort_window_secs ?? 10
    if (!Number.isInteger(w) || w < 3 || w > 120) e.abortWindow = tx('configureTest.mustBe3To120')
  }
  for (const v of c.env ?? []) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(v.name)) e.env = tx('configureTest.variableNameUseLettersDigits', { name: v.name })
  }
  if (!isDuration(c.timeout)) e.timeout = tx('configureTest.forExample30s')
  if (!isDuration(c.graceful_stop)) e.graceful = tx('configureTest.forExample5s')
  return e
}
