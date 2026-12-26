import type { Slo, TestConfig, TestOptions } from './types'

/** 컨트롤러에 내장된 연습용 서버 주소. 에이전트가 실행할 때 채워 주므로 따로 정하지 않아도 됨 */
export const PRACTICE_ENV = 'SGRINDER_PRACTICE_URL'

/** 목표를 따로 정하지 않은 테스트에 쓰는 기본 판정 기준 */
export const DEFAULT_SLO: Slo = {
  max_error_rate_pct: 1,
  max_p95_ms: null,
  min_tps: null,
  abort_on_breach: false,
  abort_window_secs: 10,
}

/** 스크립트 options 값으로 채운 기본 테스트 설정. */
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
