import { serverText, tx } from '@/shared/i18n'

/** Extracts the script position and an easy explanation from a failure message. */
export interface FailureInfo {
  path: string | null
  line: number | null
  /** Original message without the position */
  message: string
  /** Plain explanation, if the cause is a common one */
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
  if (nilGlobal) hint = tx('testRun.cantFindAnythingNamedCheck', { name: nilGlobal[1] })
  else if (/syntax error|unexpected symbol|'end' expected|near/.test(message)) hint = tx('testRun.syntaxErrorCheckForA')
  else if (/agents? available|에이전트/.test(message)) hint = tx('testRun.notEnoughAgentsAreAvailable')
  else if (/connection refused|connect/i.test(message) && !/controller|disconnected/i.test(message)) hint = tx('testRun.couldntConnectToTheTarget')
  return { path, line, message: serverText(message), hint }
}
