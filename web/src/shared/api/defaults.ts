import type { Slo, TestConfig, TestOptions } from './types'

/** Address of the practice server built into the controller. The agent fills it in at run time, so it needs no setting */
export const PRACTICE_ENV = 'SGRINDER_PRACTICE_URL'

/** Default criteria for tests without goals of their own */
export const DEFAULT_SLO: Slo = {
  max_error_rate_pct: 1,
  max_p95_ms: null,
  min_tps: null,
  abort_on_breach: false,
  abort_window_secs: 10,
}

/** Default test settings, filled in from the script's options. */
export function defaultTestConfig(scriptPath: string, o?: TestOptions | null): TestConfig {
  return {
    agents: 1,
    vusers_per_agent: o?.vusers ?? 10,
    region: null,
    script_path: scriptPath,
    script_revision: null,
    target_hosts: [],
    threshold: o?.iterations != null ? 'iterations' : 'duration',
    duration: o && o.duration !== '0s' ? o.duration : '1m',
    iterations: o?.iterations ?? null,
    ramp_up: { enabled: false, initial: 0, step: 10, initial_sleep: '0s', interval: '1s' },
    sampling_interval: 1,
    ignore_samples: 0,
    safe_distribution: false,
    ignore_too_many_errors: false,
    param: '',
    graceful_stop: o?.graceful_stop ?? '5s',
    timeout: o?.timeout ?? '30s',
    insecure: o?.insecure ?? false,
    slo: { ...DEFAULT_SLO },
    load_model: o?.rate ? 'rate' : 'vusers',
    rate: o?.rate ?? null,
    env: [],
  }
}
