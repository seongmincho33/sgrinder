import type { ErrorSample } from '@/shared/api'

export interface SampleGroup {
  key: string
  name: string
  error: string
  samples: ErrorSample[]
}

/** Groups samples with the same request name and error. The group with the newest sample comes first */
export function groupSamples(samples: ErrorSample[]): SampleGroup[] {
  const m = new Map<string, SampleGroup>()
  for (const s of samples) {
    const key = `${s.name}\u0000${s.error}`
    let g = m.get(key)
    if (!g) m.set(key, (g = { key, name: s.name, error: s.error, samples: [] }))
    g.samples.push(s)
  }
  const last = (g: SampleGroup) => Math.max(...g.samples.map((s) => s.at_unix_ms))
  return [...m.values()].sort((a, b) => last(b) - last(a))
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** Turns a sample into a curl command that can be sent again from a terminal. Masked values (••••) stay masked. */
export function toCurl(s: ErrorSample): string {
  const parts = ['curl', '-i']
  if (s.method && s.method !== 'GET') parts.push('-X', s.method)
  parts.push(q(s.url))
  for (const [k, v] of s.request_headers) parts.push('-H', q(`${k}: ${v}`))
  if (s.request_body) parts.push('--data-raw', q(s.request_body))
  return parts.join(' ')
}

/** Pretty-prints JSON, returns anything else unchanged */
export function prettyBody(body: string): string {
  const t = body.trim()
  if (!(t.startsWith('{') || t.startsWith('['))) return body
  try {
    return JSON.stringify(JSON.parse(t), null, 2)
  } catch {
    return body
  }
}
