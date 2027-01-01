import { expect, test } from 'vitest'
import { timeSince } from './time-since.ts'

const since = '2026-12-14T09:00:00Z'

test.each([
  ['2026-12-14T08:59:00Z', '0 min'],
  ['2026-12-14T09:59:59Z', '59 min'],
  ['2026-12-14T10:00:00Z', '1 h'],
  ['2026-12-15T08:59:00Z', '23 h'],
  ['2026-12-15T09:00:00Z', '1 day'],
  ['2026-12-16T09:00:00Z', '2 days'],
])('at %s it is %s', (now, shown) => {
  expect(timeSince(since, Date.parse(now))).toBe(shown)
})
