import type { HintId, SecurityResult } from '@/shared/api'
import { tx, type MessageKey } from '@/shared/i18n'

export type Part = keyof SecurityResult['checked']

export const PARTS: [Part, MessageKey][] = [
  ['doors', 'security.partDoors'],
  ['encryption', 'security.partEncryption'],
  ['web', 'security.partWeb'],
  ['version', 'security.partVersion'],
]

const PART_OF: Record<HintId, Part> = {
  docker_api_open: 'doors',
  telnet_open: 'doors',
  db_open: 'doors',
  search_open: 'doors',
  remote_open: 'doors',
  admin_open: 'doors',
  plain_http: 'encryption',
  cert_expired: 'encryption',
  cert_expiring: 'encryption',
  cert_name: 'encryption',
  cert_untrusted: 'encryption',
  old_tls: 'encryption',
  missing_headers: 'web',
  cookie_flags: 'web',
  actuator_open: 'web',
  directory_listing: 'web',
  api_docs_visible: 'web',
  old_version: 'version',
  version_visible: 'version',
}

export type PartState = { state: 'check' | 'note'; n: number } | { state: 'none' } | { state: 'skipped'; why: MessageKey }

/** What to say about one part. "Nothing noticed" only when it was really looked at */
export function partState(s: SecurityResult, part: Part): PartState {
  const found = s.findings.filter((f) => PART_OF[f.id] === part)
  if (found.length) return { state: found.some((f) => f.level === 'check') ? 'check' : 'note', n: found.length }
  if (s.checked[part]) return { state: 'none' }
  if (part === 'doors') return { state: 'skipped', why: s.place === 'public' ? 'security.doorsPublic' : s.place === 'same_computer' ? 'security.doorsSame' : 'security.noAnswer' }
  return { state: 'skipped', why: part === 'version' ? 'security.versionUnknown' : part === 'web' ? 'security.webSkipped' : 'security.noAnswer' }
}

/** "5 to check · 3 good to know". Empty without findings */
export const countText = (check: number, note: number) =>
  [check > 0 && tx('security.toCheck', { n: check }), note > 0 && tx('security.toKnow', { n: note })].filter(Boolean).join(' · ')

/** Name and explanation of each part, for people who never ran a check */
export const ABOUT: [MessageKey, MessageKey][] = [
  ['security.partDoors', 'security.aboutDoors'],
  ['security.partEncryption', 'security.aboutEncryption'],
  ['security.partWeb', 'security.aboutWeb'],
  ['security.partVersion', 'security.aboutVersion'],
]
