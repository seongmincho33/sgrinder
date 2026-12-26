import type { OptionOverrides, ScriptCheckResult, TestConfig, TestOptions } from '../types'

export const DEFAULT_OPTIONS: TestOptions = {
  vusers: 1,
  duration: '10s',
  ramp_up: '0s',
  iterations: null,
  graceful_stop: '5s',
  timeout: '30s',
  insecure: false,
}

const UNITS: Record<string, number> = { ms: 0.001, s: 1, m: 60, h: 3600 }

/** "30s", "1m 30s", "1h30m", "90" → seconds. Supports only what parse_duration in the engine does. */
export function parseDuration(s: string): number | null {
  const t = s.trim()
  if (t === '') return null
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t)
  const re = /(\d+(?:\.\d+)?)\s*(ms|s|m|h)/g
  let total = 0
  let consumed = ''
  for (const m of t.matchAll(re)) {
    total += Number(m[1]) * UNITS[m[2]]
    consumed += m[0]
  }
  if (consumed.replace(/\s/g, '') !== t.replace(/\s/g, '')) return null
  return total
}

export function formatDuration(secs: number): string {
  const s = Math.round(secs)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return [h && `${h}h`, m && `${m}m`, (r || (!h && !m)) && `${r}s`].filter(Boolean).join(' ')
}

/** Simple parser for the mock: reads only plain values of the options table. The engine does the real check with Lua. */
export function checkScript(src: string): ScriptCheckResult {
  if (!/function\s+run\s*\(/.test(src)) {
    return { ok: false, error: 'script must define a global function run(vu)' }
  }
  let depth = 0
  for (const ch of src.replace(/--.*$/gm, '').replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""')) {
    if (ch === '{' || ch === '(') depth++
    if (ch === '}' || ch === ')') depth--
    if (depth < 0) break
  }
  if (depth !== 0) return { ok: false, error: "syntax error: unbalanced brackets near '<eof>'" }

  const o: TestOptions = { ...DEFAULT_OPTIONS }
  const block = /options\s*=\s*\{([\s\S]*?)\n\}/.exec(src)?.[1] ?? ''
  const body = block.replace(/--.*$/gm, '')
  const num = (k: string) => {
    const m = new RegExp(`\\b${k}\\s*=\\s*(\\d+)`).exec(body)
    return m ? Number(m[1]) : undefined
  }
  const str = (k: string) => new RegExp(`\\b${k}\\s*=\\s*["']([^"']*)["']`).exec(body)?.[1]
  o.vusers = num('vusers') ?? o.vusers
  o.iterations = num('iterations') ?? null
  if (o.iterations !== null) o.duration = '0s'
  for (const k of ['duration', 'ramp_up', 'graceful_stop', 'timeout'] as const) {
    const v = str(k)
    if (v !== undefined) {
      const secs = parseDuration(v)
      if (secs === null) return { ok: false, error: `options.${k}: invalid duration '${v}' (examples: 30s, 2m, 1h30m)` }
      o[k] = formatDuration(secs)
    }
  }
  o.insecure = /\binsecure\s*=\s*true/.test(body)
  const rate = /\brate\s*=\s*(\d+(?:\.\d+)?)/.exec(body)
  if (rate) o.rate = Number(rate[1])
  return validate(o)
}

export function applyOverrides(o: TestOptions, ov: OptionOverrides): ScriptCheckResult {
  const r: TestOptions = { ...o }
  if (ov.vusers !== undefined) r.vusers = ov.vusers
  for (const k of ['duration', 'ramp_up', 'graceful_stop', 'timeout'] as const) {
    const v = ov[k]
    if (v !== undefined) {
      const secs = parseDuration(v)
      if (secs === null) return { ok: false, error: `${k}: invalid duration '${v}'` }
      r[k] = formatDuration(secs)
    }
  }
  if (ov.iterations !== undefined) {
    r.iterations = ov.iterations
    if (ov.duration === undefined) r.duration = '0s'
  }
  if (ov.insecure) r.insecure = true
  return validate(r)
}

/** Same rules as validate in the engine's options.rs. */
function validate(o: TestOptions): ScriptCheckResult {
  const d = parseDuration(o.duration) ?? 0
  const ru = parseDuration(o.ramp_up) ?? 0
  if (o.vusers < 1) return { ok: false, error: 'vusers must be at least 1' }
  if (d === 0 && o.iterations === null)
    return { ok: false, error: 'set a duration or an iteration count, otherwise the test would never end' }
  if (ru > d && o.iterations === null)
    return { ok: false, error: `ramp_up (${o.ramp_up}) is longer than duration (${o.duration}); some vusers would never start` }
  if ((parseDuration(o.timeout) ?? 0) === 0) return { ok: false, error: 'timeout must be greater than zero' }
  return { ok: true, options: o }
}

/** Data files a script reads by name, as in data.csv("users.csv") (same as data_file_names in the engine) */
export function dataFileNames(src: string): string[] {
  return [...new Set([...src.matchAll(/data\.(?:csv|text|json)\(\s*["']([^"']+)["']/g)].map((m) => m[1]))]
}

/** The name = "..." values in a script. Used for the per-request table of the mock report. */
export function requestNames(src: string): string[] {
  const names = [...src.matchAll(/name\s*=\s*["']([^"']+)["']/g)].map((m) => m[1])
  return names.length ? [...new Set(names)] : ['GET /']
}

export function checkNames(src: string): string[] {
  return [...new Set([...src.matchAll(/check\([^,]+,\s*["']([^"']+)["']\)/g)].map((m) => m[1]))]
}

/** Turns test settings (TestConfig) into engine options. With ramp-up on, ramp_up is the time to reach the last step. */
export function configToOverrides(c: TestConfig): OptionOverrides {
  const ov: OptionOverrides = {
    vusers: c.agents * c.vusers_per_agent,
    graceful_stop: c.graceful_stop,
    timeout: c.timeout,
    insecure: c.insecure,
  }
  if (c.threshold === 'duration') ov.duration = c.duration
  else if (c.iterations) ov.iterations = c.iterations
  if (c.ramp_up.enabled) {
    const steps = Math.max(0, Math.ceil((c.vusers_per_agent - c.ramp_up.initial) / Math.max(1, c.ramp_up.step)))
    const secs = (parseDuration(c.ramp_up.initial_sleep) ?? 0) + steps * (parseDuration(c.ramp_up.interval) ?? 0)
    ov.ramp_up = formatDuration(secs)
  } else {
    ov.ramp_up = '0s'
  }
  return ov
}

/** Writes a log as if the script had run once with 1 vuser (mock only). */
export function fakeValidationLog(src: string): string[] {
  const log = ['Running init() and run() once with 1 vuser']
  const re = /http\.(get|post|put|patch|delete|head)\(([^,\n]+)/g
  let ms = 8
  for (const m of src.matchAll(re)) {
    const url = m[2].replace(/BASE\s*\.\.\s*/, 'http://127.0.0.1:8080').replace(/["']/g, '').trim()
    log.push(`${m[1].toUpperCase()} ${url} -> 200 OK (${ms} ms)`)
    ms += 3
  }
  for (const c of checkNames(src)) log.push(`check "${c}": passed`)
  for (const m of src.matchAll(/print\(([^)]*)\)/g)) log.push(`print: ${m[1]}`)
  log.push('Validation passed: no errors')
  return log
}
