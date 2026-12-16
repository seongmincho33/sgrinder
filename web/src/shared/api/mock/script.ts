import type { OptionOverrides, ScriptCheckResult, TestOptions } from '../types'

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

/** "30s", "1m 30s", "1h30m", "90" → 초. 엔진의 parse_duration 과 같은 범위만 지원. */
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

/** 목업용 간이 파서: options 테이블의 단순 값만 읽습니다. 실제 검증은 엔진이 Lua 로 합니다. */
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

/** 엔진 options.rs 의 validate 와 같은 규칙. */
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

/** 스크립트의 name = "..." 들. 목업 리포트의 요청별 표에 씁니다. */
export function requestNames(src: string): string[] {
  const names = [...src.matchAll(/name\s*=\s*["']([^"']+)["']/g)].map((m) => m[1])
  return names.length ? [...new Set(names)] : ['GET /']
}

export function checkNames(src: string): string[] {
  return [...new Set([...src.matchAll(/check\([^,]+,\s*["']([^"']+)["']\)/g)].map((m) => m[1]))]
}
