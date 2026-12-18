import type { ErrorSample } from '@/shared/api'

export interface SampleGroup {
  key: string
  name: string
  error: string
  samples: ErrorSample[]
}

/** 같은 요청 이름 + 같은 에러끼리 묶음. 최근 샘플이 있는 묶음이 앞 */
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

/** 샘플을 터미널에서 다시 보내 볼 수 있는 curl 명령으로. 가려진 값(••••)은 그대로 둡니다. */
export function toCurl(s: ErrorSample): string {
  const parts = ['curl', '-i']
  if (s.method && s.method !== 'GET') parts.push('-X', s.method)
  parts.push(q(s.url))
  for (const [k, v] of s.request_headers) parts.push('-H', q(`${k}: ${v}`))
  if (s.request_body) parts.push('--data-raw', q(s.request_body))
  return parts.join(' ')
}

/** JSON 이면 보기 좋게, 아니면 그대로 */
export function prettyBody(body: string): string {
  const t = body.trim()
  if (!(t.startsWith('{') || t.startsWith('['))) return body
  try {
    return JSON.stringify(JSON.parse(t), null, 2)
  } catch {
    return body
  }
}
