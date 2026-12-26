import { tx } from '@/shared/i18n'

/**
 * Turns requests copied from the browser's developer tools (curl commands, HAR files) into a Lua script.
 * The most common start: developer tools → Network → right-click a request → "Copy as cURL" or "Save all as HAR".
 */

export interface CapturedRequest {
  method: string
  url: string
  headers: [string, string][]
  body: string
  /** Seconds the user waited between the end of the previous request and this one. Only in HAR */
  thinkSecs?: number
}

export interface ImportResult {
  requests: CapturedRequest[]
  /** What was dropped (static files and so on) or changed */
  notes: string[]
}

// ── curl ─────────────────────────────────────────────────────────

/** Splits shell words: single quotes, double quotes, $'…', backslash line breaks (Copy as cURL for bash/zsh) */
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

/** Several curl commands can be pasted at once (split at each curl at the start of a line). */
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
        /* options without a value, such as --compressed, -s, -k, -L */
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

/** Headers the browser adds by itself. Meaningless in a load test, or set by the engine */
const DROP_HEADERS = new Set([
  'host', 'content-length', 'connection', 'accept-encoding', 'keep-alive', 'upgrade-insecure-requests',
  'sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform', 'sec-fetch-dest', 'sec-fetch-mode', 'sec-fetch-site',
  'sec-fetch-user', 'priority', 'pragma', 'cache-control', 'te', 'dnt',
])

export interface HarOptions {
  /** Only requests to these hosts (all if empty) */
  hosts?: string[]
  /** Drop static files such as images, CSS, JS and fonts (default true) */
  skipStatic?: boolean
  /** Turn the time the user waited between requests into sleep (default true, under 0.2 s is ignored) */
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
      /* skip invalid URLs */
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

// ── To Lua ─────────────────────────────────────────────────────────

const lua = (s: string) => JSON.stringify(s)

/** Values of cookies and authentication headers change often, so suggest moving them to env */
const SENSITIVE = /^(authorization|cookie|x-api-key|x-auth-token|x-csrf-token)$/i

/** Request name: method + path. Numbers and UUIDs in the path become {id}, so that one API is one row */
export function requestName(method: string, url: string): string {
  let path = '/'
  try {
    path = new URL(url).pathname
  } catch {
    /* as it is */
  }
  const norm = path
    .split('/')
    .map((p) => (/^\d+$/.test(p) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p) || /^[0-9a-f]{24,}$/i.test(p) ? '{id}' : p))
    .join('/')
  return `${method} ${norm}`
}

/**
 * Puts a list of requests into a single run(). The most frequent host becomes BASE, and if BASE_URL is set under
 * Settings > environment variables, that value is used (so the same script can run against staging and production).
 */
export function toLuaScript(reqs: CapturedRequest[], source: string): string {
  const origins = new Map<string, number>()
  for (const r of reqs) {
    try {
      const o = new URL(r.url).origin
      origins.set(o, (origins.get(o) ?? 0) + 1)
    } catch {
      /* skip */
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
