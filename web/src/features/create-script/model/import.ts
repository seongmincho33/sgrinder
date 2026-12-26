import { tx } from '@/shared/i18n'

/**
 * 브라우저 개발자도구에서 복사한 요청(curl 명령, HAR 파일)을 Lua 스크립트로 바꿉니다.
 * 가장 흔한 시작 방법: 개발자도구 → 네트워크 → 요청 우클릭 → "Copy as cURL" 또는 "Save all as HAR".
 */

export interface CapturedRequest {
  method: string
  url: string
  headers: [string, string][]
  body: string
  /** 이전 요청이 끝난 뒤 이 요청을 보내기까지 사용자가 기다린 시간(초). HAR 에만 있음 */
  thinkSecs?: number
}

export interface ImportResult {
  requests: CapturedRequest[]
  /** 버린 요청(정적 파일 등)이나 바꾼 내용 설명 */
  notes: string[]
}

// ── curl ─────────────────────────────────────────────────────────

/** 셸 단어 나누기: 작은따옴표, 큰따옴표, $'…', 백슬래시 줄바꿈 (bash/zsh 의 Copy as cURL 형식) */
export function shellWords(src: string): string[] {
  const s = src.replace(/\\\r?\n/g, ' ').replace(/\^\r?\n/g, ' ')
  const out: string[] = []
  let cur = ''
  let has = false
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (/\s/.test(c)) {
      if (has) out.push(cur)
      cur = ''
      has = false
      i++
    } else if (c === "'") {
      const j = s.indexOf("'", i + 1)
      cur += s.slice(i + 1, j < 0 ? s.length : j)
      has = true
      i = j < 0 ? s.length : j + 1
    } else if (c === '$' && s[i + 1] === "'") {
      let j = i + 2
      while (j < s.length && s[j] !== "'") {
        if (s[j] === '\\' && j + 1 < s.length) {
          const n = s[j + 1]
          cur += n === 'n' ? '\n' : n === 't' ? '\t' : n === 'r' ? '\r' : n
          j += 2
        } else cur += s[j++]
      }
      has = true
      i = j + 1
    } else if (c === '"') {
      let j = i + 1
      while (j < s.length && s[j] !== '"') {
        if (s[j] === '\\' && j + 1 < s.length && '"\\$`'.includes(s[j + 1])) {
          cur += s[j + 1]
          j += 2
        } else cur += s[j++]
      }
      has = true
      i = j + 1
    } else if (c === '\\' && i + 1 < s.length) {
      cur += s[i + 1]
      has = true
      i += 2
    } else {
      cur += c
      has = true
      i++
    }
  }
  if (has) out.push(cur)
  return out
}

/** 여러 curl 명령을 붙여넣어도 됩니다 (줄 맨 앞의 curl 로 나눔). */
export function parseCurl(src: string): ImportResult {
  const chunks = src
    .split(/(?:^|\n)\s*(?=curl\s)/)
    .map((c) => c.trim())
    .filter((c) => c.startsWith('curl'))
  if (!chunks.length) throw new Error(tx('createScript.noCurlCommandFoundIn'))
  const notes: string[] = []
  const requests = chunks.map((chunk) => {
    const w = shellWords(chunk).slice(1)
    let method = ''
    let url = ''
    const headers: [string, string][] = []
    const data: string[] = []
    let get = false
    for (let i = 0; i < w.length; i++) {
      const a = w[i]
      const next = () => w[++i] ?? ''
      if (a === '-X' || a === '--request') method = next().toUpperCase()
      else if (a === '-H' || a === '--header') {
        const h = next()
        const k = h.indexOf(':')
        if (k > 0) headers.push([h.slice(0, k).trim(), h.slice(k + 1).trim()])
      } else if (['-d', '--data', '--data-raw', '--data-binary', '--data-ascii', '--data-urlencode'].includes(a)) data.push(next())
      else if (a === '--json') {
        data.push(next())
        headers.push(['content-type', 'application/json'], ['accept', 'application/json'])
      } else if (a === '-b' || a === '--cookie') headers.push(['cookie', next()])
      else if (a === '-u' || a === '--user') headers.push(['authorization', `Basic ${btoa(next())}`])
      else if (a === '-A' || a === '--user-agent') headers.push(['user-agent', next()])
      else if (a === '-e' || a === '--referer') headers.push(['referer', next()])
      else if (a === '--url') url = next()
      else if (a === '-G' || a === '--get') get = true
      else if (a === '-F' || a === '--form') {
        next()
        notes.push(tx('createScript.theMultipartFBodyWas'))
      } else if (['-o', '--output', '-w', '--write-out', '--connect-timeout', '-m', '--max-time', '--retry', '-x', '--proxy'].includes(a)) next()
      else if (a.startsWith('-')) {
        /* --compressed, -s, -k, -L 같은 값 없는 옵션 */
      } else if (!url) url = a
    }
    if (!url) throw new Error(tx('createScript.theCurlCommandHasNo'))
    if (!/^https?:\/\//i.test(url)) url = `http://${url}`
    let body = data.join('&')
    if (get && body) {
      url += (url.includes('?') ? '&' : '?') + body
      body = ''
    }
    if (!method) method = body ? 'POST' : 'GET'
    return { method, url, headers, body }
  })
  return { requests, notes: [...new Set(notes)] }
}

// ── HAR ──────────────────────────────────────────────────────────

interface HarEntry {
  startedDateTime?: string
  time?: number
  request: {
    method: string
    url: string
    headers?: { name: string; value: string }[]
    postData?: { mimeType?: string; text?: string }
  }
  response?: { content?: { mimeType?: string } }
  _resourceType?: string
}

const STATIC = /\.(png|jpe?g|gif|webp|svg|ico|css|js|mjs|map|woff2?|ttf|otf|eot|mp4|webm|mp3)(\?|$)/i
const STATIC_TYPES = new Set(['image', 'stylesheet', 'script', 'font', 'media', 'manifest', 'other', 'ping', 'websocket'])

/** 브라우저가 알아서 붙이는 헤더. 부하 테스트에는 의미 없거나 엔진이 직접 정함 */
const DROP_HEADERS = new Set([
  'host', 'content-length', 'connection', 'accept-encoding', 'keep-alive', 'upgrade-insecure-requests',
  'sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform', 'sec-fetch-dest', 'sec-fetch-mode', 'sec-fetch-site',
  'sec-fetch-user', 'priority', 'pragma', 'cache-control', 'te', 'dnt',
])

export interface HarOptions {
  /** 이 호스트들의 요청만 (비우면 전부) */
  hosts?: string[]
  /** 이미지, CSS, JS, 폰트 같은 정적 파일 빼기 (기본 true) */
  skipStatic?: boolean
  /** 요청 사이 사용자가 기다린 시간을 sleep 으로 (기본 true, 0.2초 미만은 무시) */
  keepThinkTime?: boolean
}

export function harHosts(text: string): { host: string; count: number }[] {
  const entries = harEntries(text)
  const m = new Map<string, number>()
  for (const e of entries) {
    try {
      const h = new URL(e.request.url).host
      m.set(h, (m.get(h) ?? 0) + 1)
    } catch {
      /* 잘못된 URL 은 건너뜀 */
    }
  }
  return [...m.entries()].map(([host, count]) => ({ host, count })).sort((a, b) => b.count - a.count)
}

function harEntries(text: string): HarEntry[] {
  let j: { log?: { entries?: HarEntry[] } }
  try {
    j = JSON.parse(text)
  } catch {
    throw new Error(tx('createScript.couldntReadTheHarFile'))
  }
  const entries = j.log?.entries
  if (!Array.isArray(entries)) throw new Error(tx('createScript.theHarFileHasNo'))
  return entries
}

export function parseHar(text: string, o: HarOptions = {}): ImportResult {
  const skipStatic = o.skipStatic ?? true
  const keepThink = o.keepThinkTime ?? true
  const entries = harEntries(text)
  const notes: string[] = []
  let skipped = 0
  let otherHost = 0
  const requests: CapturedRequest[] = []
  let prevEnd: number | null = null
  for (const e of entries) {
    const r = e.request
    let u: URL
    try {
      u = new URL(r.url)
    } catch {
      continue
    }
    if (!/^https?:$/.test(u.protocol)) continue
    if (o.hosts?.length && !o.hosts.includes(u.host)) {
      otherHost++
      continue
    }
    const type = e._resourceType?.toLowerCase()
    if (skipStatic && (STATIC.test(u.pathname) || (type && STATIC_TYPES.has(type) && type !== 'other'))) {
      skipped++
      continue
    }
    const start = e.startedDateTime ? Date.parse(e.startedDateTime) : NaN
    let thinkSecs: number | undefined
    if (keepThink && prevEnd !== null && Number.isFinite(start)) {
      const gap = (start - prevEnd) / 1000
      if (gap >= 0.2) thinkSecs = Math.round(gap * 10) / 10
    }
    if (Number.isFinite(start)) prevEnd = start + (e.time ?? 0)
    const headers = (r.headers ?? [])
      .filter((h) => !h.name.startsWith(':') && !DROP_HEADERS.has(h.name.toLowerCase()))
      .map((h) => [h.name.toLowerCase(), h.value] as [string, string])
    requests.push({ method: r.method.toUpperCase(), url: r.url, headers, body: r.postData?.text ?? '', thinkSecs })
  }
  if (skipped) notes.push(tx('createScript.leftOutStaticFilesImages', { n: skipped }))
  if (otherHost) notes.push(tx('createScript.leftOutRequestsToHosts', { n: otherHost }))
  if (!requests.length) throw new Error(tx('createScript.thereAreNoRequestsTo'))
  if (requests.length > 50) notes.push(tx('createScript.requestsIsALotKeeping', { n: requests.length }))
  return { requests, notes }
}

// ── Lua 로 ───────────────────────────────────────────────────────

const lua = (s: string) => JSON.stringify(s)

/** 쿠키와 인증 헤더는 값이 바뀌기 쉬워서 env 로 빼기를 권함 */
const SENSITIVE = /^(authorization|cookie|x-api-key|x-auth-token|x-csrf-token)$/i

/** 요청 이름: 메서드 + 경로. 숫자·UUID 경로 조각은 {id} 로 묶어서 같은 API 를 한 줄로 집계 */
export function requestName(method: string, url: string): string {
  let path = '/'
  try {
    path = new URL(url).pathname
  } catch {
    /* 그대로 */
  }
  const norm = path
    .split('/')
    .map((p) => (/^\d+$/.test(p) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p) || /^[0-9a-f]{24,}$/i.test(p) ? '{id}' : p))
    .join('/')
  return `${method} ${norm}`
}

/**
 * 요청 목록을 하나의 run() 으로. 가장 많이 나온 호스트는 BASE 로 묶고, 설정 > 환경 변수의
 * BASE_URL 이 있으면 그 값을 씁니다(스테이징·운영 주소를 바꿔 가며 같은 스크립트를 돌릴 수 있게).
 */
export function toLuaScript(reqs: CapturedRequest[], source: string): string {
  const origins = new Map<string, number>()
  for (const r of reqs) {
    try {
      const o = new URL(r.url).origin
      origins.set(o, (origins.get(o) ?? 0) + 1)
    } catch {
      /* 건너뜀 */
    }
  }
  const base = [...origins.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
  const hadSensitive = reqs.some((r) => r.headers.some(([k]) => SENSITIVE.test(k)))
  const lines: string[] = []
  for (const [i, r] of reqs.entries()) {
    const name = requestName(r.method, r.url)
    const url = base && r.url.startsWith(base) ? `BASE .. ${lua(r.url.slice(base.length) || '/')}` : lua(r.url)
    const hs = r.headers.filter(([k]) => k.toLowerCase() !== 'user-agent')
    const opt = [
      `name = ${lua(name)}`,
      hs.length ? `headers = {\n${hs.map(([k, v]) => `      [${lua(k.toLowerCase())}] = ${lua(v)},`).join('\n')}\n    }` : null,
    ].filter(Boolean)
    const optStr = opt.length === 1 ? `{ ${opt[0]} }` : `{\n    ${opt.join(',\n    ')},\n  }`
    const m = r.method.toLowerCase()
    const hasBody = r.body !== '' && !['GET', 'HEAD', 'DELETE'].includes(r.method)
    const v = `r${i + 1}`
    if (r.thinkSecs) lines.push(`  sleep(${r.thinkSecs})`)
    if (['get', 'post', 'put', 'patch', 'delete', 'head'].includes(m)) {
      lines.push(
        hasBody
          ? `  local ${v} = http.${m}(${url}, ${lua(r.body)}, ${optStr})`
          : ['post', 'put', 'patch'].includes(m)
            ? `  local ${v} = http.${m}(${url}, "", ${optStr})`
            : `  local ${v} = http.${m}(${url}, ${optStr})`,
      )
    } else {
      lines.push(`  local ${v} = http.request({ method = ${lua(r.method)}, url = ${url}${hasBody ? `, body = ${lua(r.body)}` : ''}, ${opt.join(', ')} })`)
    }
    lines.push(`  check(${v}.status < 400, ${lua(tx('createScript.nameOk', { name }))}, ${v})`)
  }
  return `-- ${tx('createScript.luaHeader', { source, n: reqs.length })}
-- ${tx('createScript.luaFailedChecks')}
options = {
  vusers = 10,
  duration = "1m",
}

-- ${tx('createScript.luaBaseUrl')}
local BASE = env.BASE_URL or ${lua(base)}
${hadSensitive ? `\n-- ${tx('createScript.luaSensitive')}\n-- ${tx('createScript.luaSensitiveFix')}\n` : ''}
function init(vu)
  -- ${tx('createScript.luaInit')}
end

function run(vu)
${lines.join('\n')}
end
`
}
