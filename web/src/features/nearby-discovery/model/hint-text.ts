import type { HintId } from '@/shared/api'
import type { MessageKey } from '@/shared/i18n'

/** What a hint is about, why it matters, and how to close it */
export const HINT_TEXT: Record<HintId, { title: MessageKey; why: MessageKey; fix: MessageKey }> = {
  docker_api_open: { title: 'nearbyHint.dockerTitle', why: 'nearbyHint.dockerWhy', fix: 'nearbyHint.dockerFix' },
  telnet_open: { title: 'nearbyHint.telnetTitle', why: 'nearbyHint.telnetWhy', fix: 'nearbyHint.telnetFix' },
  db_open: { title: 'nearbyHint.dbTitle', why: 'nearbyHint.dbWhy', fix: 'nearbyHint.dbFix' },
  search_open: { title: 'nearbyHint.searchTitle', why: 'nearbyHint.searchWhy', fix: 'nearbyHint.searchFix' },
  actuator_open: { title: 'nearbyHint.actuatorTitle', why: 'nearbyHint.actuatorWhy', fix: 'nearbyHint.actuatorFix' },
  directory_listing: { title: 'nearbyHint.listingTitle', why: 'nearbyHint.listingWhy', fix: 'nearbyHint.listingFix' },
  api_docs_visible: { title: 'nearbyHint.docsTitle', why: 'nearbyHint.docsWhy', fix: 'nearbyHint.docsFix' },
  old_version: { title: 'nearbyHint.oldTitle', why: 'nearbyHint.oldWhy', fix: 'nearbyHint.oldFix' },
  version_visible: { title: 'nearbyHint.versionTitle', why: 'nearbyHint.versionWhy', fix: 'nearbyHint.versionFix' },
}
