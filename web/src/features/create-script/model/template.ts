import { tx } from '@/shared/i18n'

export interface ScriptTemplateInput {
  url: string
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  headers: [string, string][]
  cookies: [string, string][]
  params: [string, string][]
  body: string
}

const lua = (s: string) => JSON.stringify(s) // a JSON string literal is also a valid Lua string

/** Creates a Lua script that sends one request, like nGrinder's "create a script from a URL". */
export function scriptTemplate(i: ScriptTemplateInput): string {
  let url = i.url.trim() || 'http://127.0.0.1:8080/'
  const params = i.params.filter(([k]) => k.trim())
  if (params.length) {
    const q = params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
    url += (url.includes('?') ? '&' : '?') + q
  }
  const headers = i.headers.filter(([k]) => k.trim())
  const cookies = i.cookies.filter(([k]) => k.trim())
  if (cookies.length) headers.push(['cookie', cookies.map(([k, v]) => `${k}=${v}`).join('; ')])
  const hasBody = !['GET', 'DELETE'].includes(i.method) && i.body.trim() !== ''
  const opts = [
    `    name = ${lua(`${i.method} ${new URL(url, 'http://x').pathname}`)},`,
    headers.length
      ? `    headers = {\n${headers.map(([k, v]) => `      [${lua(k.trim().toLowerCase())}] = ${lua(v)},`).join('\n')}\n    },`
      : null,
  ]
    .filter(Boolean)
    .join('\n')
  const m = i.method.toLowerCase()
  const call = hasBody
    ? `http.${m}(URL, BODY, {\n${opts}\n  })`
    : ['get', 'delete'].includes(m)
      ? `http.${m}(URL, {\n${opts}\n  })`
      : `http.${m}(URL, "", {\n${opts}\n  })`
  return `-- ${i.method} ${url}
options = {
  vusers = 10,
  duration = "1m",
}

local URL = ${lua(url)}
${hasBody ? `local BODY = ${lua(i.body)}\n` : ''}
function init(vu)
  -- ${tx('createScript.luaInit')}
end

function run(vu)
  local res = ${call}
  check(res.status == 200, "status is 200")
end
`
}
