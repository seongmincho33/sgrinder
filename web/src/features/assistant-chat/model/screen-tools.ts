import { openPage, pointAt, pressTarget, readScreen, setFields, undoChange, type FieldValue, type PointRequest, type SetResult } from '@/shared/screen'
import type { ScreenCall, ScreenResult } from '@/shared/api'

/** Tools run by this browser instead of the controller (same names as in crates/controller/src/assistant/screen.rs) */
export const SCREEN_TOOLS = new Set(['read_screen', 'open_page', 'set_fields', 'press', 'point_at', 'undo_changes'])

/** Upper limit of screen-control round trips for one message */
export const MAX_SCREEN_ROUNDS = 20

async function run(name: string, raw: unknown): Promise<unknown> {
  const i = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
  switch (name) {
    case 'read_screen':
      return readScreen(list<string>(i.ids))
    case 'open_page':
      return openPage(String(i.path ?? ''), i.discard_edits === true)
    case 'press':
      return pressTarget(String(i.id ?? ''), i.discard_edits === true)
    case 'set_fields': {
      const r = await setFields(list<{ id: string; value: FieldValue }>(i.fields))
      if (!r.changed.length && r.failed.length) throw new Error(JSON.stringify(r))
      return r
    }
    case 'point_at': {
      const r = await pointAt(list<PointRequest>(i.items))
      if (r.length && !r.some((x) => x.ok)) throw new Error(JSON.stringify(r))
      return r
    }
    case 'undo_changes':
      return undoChange(String(i.change_id ?? ''))
    default:
      throw new Error(`Unknown screen tool: ${name}`)
  }
}

/** Runs them in order. If one changes the screen, the next one works on the changed screen. */
export async function runScreenCalls(calls: ScreenCall[], onEach: (c: ScreenCall, r: ScreenResult | null) => void, signal: AbortSignal): Promise<ScreenResult[]> {
  const out: ScreenResult[] = []
  for (const c of calls) {
    if (signal.aborted) break
    onEach(c, null)
    let r: ScreenResult
    try {
      r = { id: c.id, ok: true, content: await run(c.name, c.input) }
    } catch (e) {
      r = { id: c.id, ok: false, content: e instanceof Error ? e.message : String(e) }
    }
    out.push(r)
    onEach(c, r)
  }
  return out
}

/** A set_fields result kept in the conversation history */
export function parseSetResult(content: string | undefined): SetResult | null {
  try {
    const r = JSON.parse(content ?? '') as SetResult
    return Array.isArray(r.changed) ? r : null
  } catch {
    return null
  }
}
