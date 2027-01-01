import { expect, test } from 'vitest'
import type { components } from '../api/contract.ts'
import { countsByEntry, entryOf } from './counts.ts'

type Item = components['schemas']['InboxItem']

const issue = { repository: 'o/a', number: 1, url: 'https://github.com/o/a/issues/1' }
const executionId = 'exec-1'

test.each<{ name: string; type: string; rest?: Partial<Item>; entry: string }>([
  { name: 'a decision without an issue', type: 'decision_to_make', rest: { executionId }, entry: '/new-work' },
  { name: 'a plan without an issue', type: 'plan_to_approve', rest: { executionId }, entry: '/new-work' },
  { name: 'a mock without an issue', type: 'mock_to_check', rest: { executionId }, entry: '/new-work' },
  { name: 'a plan', type: 'plan_to_approve', rest: { issue }, entry: '/detailing' },
  { name: 'a mock', type: 'mock_to_check', rest: { issue }, entry: '/detailing' },
  { name: 'a Feature', type: 'feature_to_detail', rest: { issue }, entry: '/detailing' },
  { name: 'a decision of an Execution', type: 'decision_to_make', rest: { issue, executionId }, entry: '/detailing' },
  { name: 'a decision without an Execution', type: 'decision_to_make', rest: { issue }, entry: '/stopped-items' },
  { name: 'a stopped item', type: 'stopped_item', rest: { issue }, entry: '/stopped-items' },
  { name: 'an item to queue', type: 'item_to_queue', rest: { issue }, entry: '/backlog' },
  { name: 'a pull request to settle', type: 'pr_to_settle', entry: '/pull-requests' },
  { name: 'a pull request to merge', type: 'pr_to_merge', entry: '/merge' },
])('$name counts at $entry', ({ type, rest, entry }) => {
  expect([...countsByEntry([{ type, ...rest } as Item])]).toEqual([[entry, 1]])
})

test('a type the app does not know is not counted, and the rest add up', () => {
  const items = ['pr_to_merge', 'something_new', 'pr_to_merge'].map((type) => ({ type }) as unknown as Item)

  expect([...countsByEntry(items)]).toEqual([['/merge', 2]])
})

test('an item opens the route that counts it, and one of an unknown type opens none', () => {
  expect(entryOf({ type: 'pr_to_merge' } as Item)).toBe('/merge')
  expect(entryOf({ type: 'something_new' } as unknown as Item)).toBeUndefined()
})
