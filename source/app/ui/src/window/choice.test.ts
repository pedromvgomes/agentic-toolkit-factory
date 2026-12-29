import { expect, test } from 'vitest'
import { type Choice, effectiveChoice, shownName, toggled } from './choice.ts'

const covered = ['o/a', 'o/b', 'o/c']

test.each<{ name: string; kept: Choice; chosen: Choice }>([
  { name: 'all stays all', kept: null, chosen: null },
  { name: 'some are given in the order of the covered ones', kept: ['o/c', 'o/a'], chosen: ['o/a', 'o/c'] },
  { name: 'a name that is not covered is ignored', kept: ['o/gone', 'o/b'], chosen: ['o/b'] },
  { name: 'with no covered name, all are shown', kept: ['o/gone'], chosen: null },
  { name: 'every covered name is all', kept: ['o/a', 'o/b', 'o/c', 'o/gone'], chosen: null },
])('of a kept choice, $name', ({ kept, chosen }) => {
  expect(effectiveChoice(kept, covered)).toEqual(chosen)
})

test('a list leaves out a repository covered later, and all does not', () => {
  expect(effectiveChoice(['o/a', 'o/b', 'o/c'], [...covered, 'o/later'])).toEqual(covered)
  expect(effectiveChoice(null, [...covered, 'o/later'])).toBeNull()
})

test.each<{ name: string; chosen: Choice; pressed: string; next: Choice }>([
  { name: 'unticking one of all leaves out that one', chosen: null, pressed: 'o/b', next: ['o/a', 'o/c'] },
  { name: 'unticking one of some leaves it out too', chosen: ['o/a', 'o/c'], pressed: 'o/a', next: ['o/c'] },
  { name: 'ticking one adds it', chosen: ['o/c'], pressed: 'o/a', next: ['o/a', 'o/c'] },
  { name: 'ticking the last one left out chooses all', chosen: ['o/a', 'o/c'], pressed: 'o/b', next: null },
  { name: 'unticking the last one ticked chooses all', chosen: ['o/c'], pressed: 'o/c', next: null },
])('$name', ({ chosen, pressed, next }) => {
  expect(toggled(chosen, covered, pressed)).toEqual(next)
})

test('a repository is shown with its owner only when two covered ones share the name', () => {
  const names = ['one/same', 'two/same', 'one/other']

  expect(names.map((name) => shownName(name, names))).toEqual(['one/same', 'two/same', 'other'])
})
