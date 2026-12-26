import { useSyncExternalStore } from 'react'
import { reducedMotion, scrollTo } from './pointers'
import {
  allTargets, editorOf, fieldError, isPressable, isSecret, labelOf, openAround, publicValue, rawValue, readScreen, sleep, waitForTarget,
  type ScreenInfo,
} from './targets'
import { lineDiff } from './measure'
import { currentVisit, goTo, hasUnsavedEdits, isKnownPath, markEdited } from './visit'

export type FieldValue = string | number | boolean | null

export interface FieldChange {
  id: string
  label: string
  before: string
  after: string
  /** Number of lines added and removed, for text with several lines (scripts) */
  lines?: { added: number; removed: number }
}

export interface SetResult {
  /** Number used for undo. Missing if nothing changed */
  change_id?: string
  changed: FieldChange[]
  failed: { id: string; error: string }[]
}

interface Batch {
  visit: number
  before: Map<string, string>
  after: Map<string, string>
  undone: boolean
}

const batches = new Map<string, Batch>()
let version = 0
const subs = new Set<() => void>()
const emit = () => (version++, subs.forEach((f) => f()))
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f))

const snapshot = () => {
  const m = new Map<string, string>()
  for (const el of allTargets()) {
    const v = rawValue(el)
    if (v !== null) m.set(el.dataset.ui!, v)
  }
  return m
}

/** Sets the value through the native setter and sends an event, so that React notices the change */
function nativeSet(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLInputElement ? HTMLInputElement : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLSelectElement
  Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
}

/** Sets a value, and returns the reason if it could not */
function write(el: HTMLElement, value: FieldValue): string | null {
  const editor = editorOf(el)
  const text = value === null ? '' : String(value)
  if (editor) {
    if (editor.readOnly) return 'This text is read-only here'
    editor.set(text)
    markEdited(el)
    return null
  }
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) || (el instanceof HTMLInputElement && el.type === 'file'))
    return 'Not an input field'
  if (el.disabled) return 'This field is disabled right now. Another setting probably has to be chosen first'
  if (el instanceof HTMLSelectElement) {
    const opts = [...el.options]
    const o = opts.find((x) => x.value === text) ?? opts.find((x) => x.text.trim() === text.trim())
    if (!o) return `No such option. Options: ${opts.slice(0, 40).map((x) => x.value).join(', ')}`
    if (el.value !== o.value) nativeSet(el, o.value)
    return null
  }
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    if (text !== 'true' && text !== 'false') return 'Use true or false'
    if (el.type === 'radio' && text === 'false') return el.checked ? 'Choose the other option of this group instead' : null
    if (el.checked !== (text === 'true')) el.click()
    return null
  }
  if (el.value !== text) nativeSet(el, text)
  return null
}

function flash(el: HTMLElement) {
  const box = el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio') ? (el.closest('label') ?? el) : el
  const ring = 'color-mix(in oklab, var(--accent) 55%, transparent)'
  box.animate([{ boxShadow: `0 0 0 3px ${ring}` }, { boxShadow: `0 0 0 3px ${ring}`, offset: 0.7 }, { boxShadow: '0 0 0 3px transparent' }], { duration: 2400 })
}

/** Changes fields on the current screen in order. Fields that appear because of an earlier change can be changed too. */
export async function setFields(fields: { id: string; value: FieldValue }[]): Promise<SetResult> {
  const visit = currentVisit()
  const before = snapshot()
  const failed: SetResult['failed'] = []
  let scrolled = false
  for (const f of fields) {
    const el = await waitForTarget(f.id)
    if (currentVisit() !== visit) {
      failed.push({ id: f.id, error: 'The page changed before this field was set' })
      continue
    }
    if (!el) {
      failed.push({ id: f.id, error: 'Not on the screen right now. Read the screen for the available ids' })
      continue
    }
    openAround(el)
    if (!scrolled) scrollTo(el)
    if (!scrolled && !reducedMotion()) await sleep(250)
    scrolled = true
    if (!before.has(f.id)) before.set(f.id, rawValue(el) ?? '')
    const err = write(el, f.value)
    await sleep(30)
    const now = await waitForTarget(f.id)
    const got = now && rawValue(now)
    const want = f.value === null ? '' : String(f.value)
    if (err) failed.push({ id: f.id, error: err })
    // A value the browser or the screen did not accept, such as letters in a number field
    else if (now && !(now instanceof HTMLSelectElement) && got !== want && Number(got || NaN) !== Number(want || NaN))
      failed.push({ id: f.id, error: `The field did not accept this value. It now shows "${publicValue(now, got)}"` })
    if (now) {
      const invalid = fieldError(now)
      if (!err && invalid) failed.push({ id: f.id, error: `Set, but the form reports: ${invalid}` })
      flash(now)
    }
    if (!reducedMotion()) await sleep(120)
  }
  const after = snapshot()
  const changed: FieldChange[] = []
  for (const el of allTargets()) {
    const id = el.dataset.ui!
    const [a, b] = [before.get(id), after.get(id)]
    if (a === undefined || b === undefined || a === b) continue
    // It is enough to report the one that was chosen
    if (el instanceof HTMLInputElement && el.type === 'radio' && b === 'false') continue
    changed.push({ id, label: labelOf(el), before: publicValue(el, a, 120)!, after: publicValue(el, b, 120)!, lines: editorOf(el) && !isSecret(el) ? lineDiff(a, b) : undefined })
  }
  if (!changed.length || currentVisit() !== visit) return { changed, failed }
  const change_id = crypto.randomUUID?.() ?? `${Date.now()}-${batches.size}`
  batches.set(change_id, { visit, before, after, undone: false })
  emit()
  return { change_id, changed, failed }
}

export type UndoState = 'available' | 'undone' | 'gone'

export function undoState(id: string): UndoState {
  const b = batches.get(id)
  return !b ? 'gone' : b.undone ? 'undone' : b.visit === currentVisit() ? 'available' : 'gone'
}

export function useUndoState(id: string): UndoState {
  useSyncExternalStore(subscribe, () => `${version}:${currentVisit()}`)
  return undoState(id)
}

/** The undo button must be redrawn when the screen changes */
export const refreshUndo = emit

export interface UndoResult {
  restored: number
  /** Left alone because a person edited the field afterwards */
  kept: string[]
}

/** Back to the values before the change. Fields edited again afterwards stay as they are. */
export async function undoChange(id: string): Promise<UndoResult> {
  const b = batches.get(id)
  const state = undoState(id)
  if (!b || state !== 'available') throw new Error(state === 'undone' ? 'Already undone' : 'The page these fields were on is no longer open')
  b.undone = true
  const now = snapshot()
  const kept = new Set([...b.after].filter(([k, v]) => b.before.get(k) !== v && now.has(k) && now.get(k) !== v).map(([k]) => k))
  const touched = new Set([...b.after.keys(), ...b.before.keys()].filter((k) => b.before.get(k) !== b.after.get(k) && !kept.has(k)))
  // Restoring one field can make others appear or change with it, so repeat until nothing changes
  for (let pass = 0; pass < 4; pass++) {
    let wrote = false
    for (const [key, value] of b.before) {
      if (!touched.has(key)) continue
      const el = allTargets().find((x) => x.dataset.ui === key)
      if (!el || rawValue(el) === value) continue
      if (el instanceof HTMLInputElement && el.type === 'radio' && value === 'false') continue
      if (write(el, value) === null) {
        wrote = true
        flash(el)
      }
      await sleep(30)
    }
    if (!wrote) break
  }
  emit()
  return { restored: touched.size, kept: [...kept] }
}

const UNSAVED = 'This page has edits that are not saved and would be lost. Ask the person first, then call again with discard_edits: true'

/** Until the new screen settles: it counts as done when the number of elements stays the same for a moment */
async function settle(): Promise<ScreenInfo> {
  let last = -1
  let same = 0
  for (let i = 0; i < 30 && same < 3; i++) {
    await sleep(100)
    const n = allTargets().length
    same = n === last ? same + 1 : 0
    last = n
  }
  return readScreen()
}

export async function openPage(path: string, discardEdits = false): Promise<ScreenInfo> {
  if (!isKnownPath(path)) throw new Error('No such page in this app')
  if (path === location.pathname + location.search) return readScreen()
  if (!discardEdits && hasUnsavedEdits()) throw new Error(UNSAVED)
  goTo(path)
  return settle()
}

/** Presses a button or link for the user. Buttons that send load or change stored data can be pressed only by a person. */
export async function pressTarget(id: string, discardEdits = false): Promise<{ pressed: string; screen: ScreenInfo }> {
  const el = await waitForTarget(id)
  if (!el) throw new Error('Not on the screen right now. Read the screen for the available ids')
  if (!isPressable(el)) throw new Error('Only the person can press this. Point at it and tell them what it does')
  if ((el as HTMLButtonElement).disabled) throw new Error('This button is disabled right now')
  const pressed = labelOf(el)
  if (el instanceof HTMLAnchorElement) {
    const path = el.pathname + el.search
    if (el.origin !== location.origin || el.target === '_blank' || !isKnownPath(path)) throw new Error('This link leaves the app, so only the person can open it')
    return { pressed, screen: await openPage(path, discardEdits) }
  }
  openAround(el)
  scrollTo(el)
  flash(el)
  if (!reducedMotion()) await sleep(250)
  el.click()
  return { pressed, screen: await settle() }
}

