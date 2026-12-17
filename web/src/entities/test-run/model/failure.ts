/** 실패 메시지에서 스크립트 위치와, 사람이 읽기 쉬운 설명을 뽑습니다. */
export interface FailureInfo {
  path: string | null
  line: number | null
  /** 위치를 뺀 원래 메시지 */
  message: string
  /** 흔한 원인이면 쉬운 말 설명 */
  hint: string | null
}

const LOC = /^\s*(?:\[string "|@)?([\w./-]+\.lua)"?\]?:(\d+):\s*([\s\S]*)$/

export function explainFailure(raw: string | null | undefined): FailureInfo | null {
  if (!raw) return null
  const m = LOC.exec(raw)
  const path = m ? m[1] : null
  const line = m ? Number(m[2]) : null
  const message = (m ? m[3] : raw).trim()
  let hint: string | null = null
  const nilGlobal = /attempt to (?:call|index) a nil value \((?:global|field) '([^']+)'\)/.exec(message)
  if (nilGlobal) hint = `'${nilGlobal[1]}' 라는 이름을 찾지 못했습니다. 철자가 맞는지(예: http, json, check) 확인하세요.`
  else if (/syntax error|unexpected symbol|'end' expected|near/.test(message)) hint = '문법 오류입니다. 괄호나 end 가 빠지지 않았는지 확인하세요.'
  else if (/에이전트/.test(message)) hint = '쓸 수 있는 에이전트가 모자랍니다. 에이전트 수를 줄이거나 에이전트를 더 띄운 뒤 다시 실행하세요.'
  else if (/connection refused|connect/i.test(message)) hint = '대상 서버에 연결하지 못했습니다. 주소와 포트, 서버가 켜져 있는지 확인하세요.'
  return { path, line, message, hint }
}
