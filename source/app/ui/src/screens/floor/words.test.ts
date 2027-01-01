import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ageOf, headingOf, subtitleOf } from './words.ts'

const readAt = new Date(2026, 11, 14, 9, 26).toISOString()

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 14, 9, 30))
})
afterEach(() => vi.useRealTimers())

test.each([
  { count: 18, narrowed: false, reachable: true, heading: '18 things need you' },
  { count: 1, narrowed: false, reachable: true, heading: '1 thing needs you' },
  { count: 5, narrowed: true, reachable: true, heading: '5 things need you here' },
  { count: 1, narrowed: true, reachable: true, heading: '1 thing needs you here' },
  { count: 0, narrowed: false, reachable: true, heading: 'Nothing needs you' },
  { count: 0, narrowed: true, reachable: true, heading: 'Nothing needs you' },
  { count: 18, narrowed: false, reachable: false, heading: '18 things needed you at 09:26' },
  { count: 1, narrowed: true, reachable: false, heading: '1 thing needed you at 09:26' },
  { count: 0, narrowed: false, reachable: false, heading: 'Nothing needed you at 09:26' },
])('$count waiting, narrowed $narrowed, reachable $reachable: "$heading"', ({ count, narrowed, reachable, heading }) => {
  expect(headingOf(count, narrowed, { readAt, reachable })).toBe(heading)
})

test('a heading as of an earlier day shows its date', () => {
  const earlier = new Date(2026, 11, 13, 9, 26).toISOString()

  expect(headingOf(2, false, { readAt: earlier, reachable: false })).toBe('2 things needed you at 13 Dec 09:26')
})

const covered = ['o/a', 'o/b', 'o/c']
const line = ', on the line from request to merge'

test.each([
  { count: 2, reachable: true, chosen: null, names: covered, text: `Across 3 repositories${line}` },
  { count: 2, reachable: true, chosen: null, names: ['o/a'], text: `Across 1 repository${line}` },
  { count: 2, reachable: true, chosen: ['o/b'], names: covered, text: `In b${line}` },
  { count: 2, reachable: true, chosen: ['o/a', 'o/b'], names: covered, text: `In 2 repositories${line}` },
  { count: 0, reachable: true, chosen: null, names: covered, text: 'Across 3 repositories. You will be told when that changes.' },
  { count: 2, reachable: false, chosen: null, names: covered, text: 'Trying again every 30 seconds' },
  { count: 2, reachable: true, chosen: null, names: undefined, text: undefined },
])('the subtitle is "$text"', ({ count, reachable, chosen, names, text }) => {
  expect(subtitleOf(count, reachable, chosen, names)).toBe(text)
})

test.each([
  { since: new Date(2026, 11, 14, 9, 14), age: '12 min' },
  { since: new Date(2026, 11, 14, 8, 27), age: '59 min' },
  { since: new Date(2026, 11, 14, 8, 26), age: '1 h' },
  { since: new Date(2026, 11, 14, 7, 0), age: '2 h' },
  { since: new Date(2026, 11, 13, 9, 27), age: '23 h' },
  { since: new Date(2026, 11, 13, 9, 26), age: '1 day' },
  { since: new Date(2026, 11, 13, 9, 0), age: '1 day' },
  { since: new Date(2026, 11, 11, 9, 0), age: '3 days' },
  { since: new Date(2026, 11, 14, 9, 30), age: '0 min' },
])('an age read then is "$age"', ({ since, age }) => {
  expect(ageOf(since.toISOString(), readAt)).toBe(age)
})
