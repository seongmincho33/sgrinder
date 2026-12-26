import { expect, it } from 'vitest'
import { daysOld } from './flaws'

it('counts whole days since the newest entry', () => {
  const now = Date.parse('2027-03-01T12:00:00Z')
  expect(daysOld('2027-03-01', now)).toBe(0)
  expect(daysOld('2026-12-25', now)).toBe(66)
  expect(daysOld('2027-03-05', now)).toBe(0)
})
