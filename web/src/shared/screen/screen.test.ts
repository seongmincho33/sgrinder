import { describe, expect, it } from 'vitest'
import { indicesIn, lineDiff, measureRange } from './measure'
import { placeNotes } from './place'
import { isKnownPath, PAGE_PATHS } from './visit'

const sources = import.meta.glob<string>('../../**/*.tsx', { query: '?raw', import: 'default', eager: true })

describe('buttons the assistant may press', () => {
  // When you add data-ui-press to a new button, list it here too. Never add buttons that send load (run, schedule, validate, scan),
  // save a script, delete something, or approve something.
  const ALLOWED = [
    '{`${ui}-${it.value}`}', '{`list-filter-${v}`}', '{`nearby-${host.ip}`}', '{`nearby-${svc.host}-${svc.port}`}', '{`new-script-from-${m}`}', '{`report-tab-${k}`}',
    'charts-as-table', 'charts-show-all', 'env-add', 'list-compare', 'list-next', 'list-previous', 'new-script-cancel',
    'report-baseline', 'report-comment-save', 'script-new', 'stats-cumulative', 'stats-latest', 'target-host-add',
    'test-save', 'test-schedule-open',
  ]
  it('is exactly the reviewed list', () => {
    const found = Object.values(sources).flatMap((s) => [...s.matchAll(/data-ui=(\{`[^`]*`\}|"[^"]*")\s+data-ui-press/g)].map((m) => m[1].replace(/"/g, '')))
    const marks = Object.values(sources).join('\n').match(/\bdata-ui-press\b/g)!.length
    expect([...found].sort()).toEqual([...ALLOWED].sort())
    expect(marks).toBe(found.length)
  })
})

describe('pages', () => {
  it('matches the router', () => {
    const router = Object.entries(sources).find(([k]) => k.endsWith('/router.tsx'))![1]
    expect([...router.matchAll(/path: '([^']+)'/g)].map((m) => m[1]).sort()).toEqual([...PAGE_PATHS].sort())
  })
  it('accepts only pages of this app', () => {
    for (const p of ['/', '/tests/1712-3', '/tests/new?script=a%2Fb.lua', '/scripts/edit?path=x', '/settings#env']) expect(isKnownPath(p), p).toBe(true)
    for (const p of ['', 'tests', '//evil.example', 'https://evil.example/tests', '/api/tests', '/tests/a/b', 'javascript:alert(1)']) expect(isKnownPath(p), p).toBe(false)
  })
})

describe('measureRange', () => {
  const data = [
    [0, 1, 2, 3, 4],
    [10, 50, 5, null, 7],
  ]
  it('picks the smallest and largest drawn values and when they happened', () => {
    expect(measureRange(['p95'], data, 1, 4)).toEqual([{ series: 'p95', min: 5, max: 50, min_at_secs: 2, max_at_secs: 1 }])
  })
  it('uses the nearest sample when the range falls between samples', () => {
    expect(indicesIn([0, 10, 20], 11, 13)).toEqual([1])
  })
  it('skips series without values', () => {
    expect(measureRange(['a', 'b'], data, 3, 3)).toEqual([])
  })
})

it('counts added and removed lines', () => {
  expect(lineDiff('a\nb\nc', 'a\nx\ny\nc')).toEqual({ added: 2, removed: 1 })
})

describe('placeNotes', () => {
  const view = { width: 1000, height: 800, top: 50 }
  const size = { width: 200, height: 60 }
  it('goes below the element, or above when there is no room', () => {
    expect(placeNotes([{ left: 100, top: 100, width: 50, height: 30 }], [size], view)).toEqual([{ left: 100, top: 138 }])
    expect(placeNotes([{ left: 100, top: 740, width: 50, height: 30 }], [size], view)).toEqual([{ left: 100, top: 672 }])
  })
  it('stays inside the window', () => {
    expect(placeNotes([{ left: 950, top: 100, width: 50, height: 30 }], [size], view)[0]!.left).toBe(792)
  })
  it('keeps notes of neighbouring elements apart', () => {
    const t = { left: 100, top: 100, width: 50, height: 30 }
    const [a, b] = placeNotes([t, { ...t, top: 110 }], [size, size], view) as { left: number; top: number }[]
    expect(a.left + 200 <= b.left || b.left + 200 <= a.left || a.top + 60 <= b.top || b.top + 60 <= a.top).toBe(true)
  })
  it('stays clear of the assistant panel', () => {
    const [a] = placeNotes([{ left: 100, top: 300, width: 200, height: 200 }], [size], view, [{ left: 0, top: 480, width: 1000, height: 320 }])
    expect(a!.top + 60).toBeLessThanOrEqual(480)
  })
  it('hides the note of an element scrolled out of view', () => {
    expect(placeNotes([{ left: 0, top: -200, width: 10, height: 10 }, null], [size, size], view)).toEqual([null, null])
  })
})
