import { expect, test } from 'vitest'
import { captionOf, type Read } from './captions.ts'

type Station = Parameters<typeof captionOf>[0]
type Item = NonNullable<Read['items']>[number]

const crates = (...states: Station['crates'][number]['state'][]) =>
  states.map((state) => ({ state, repository: 'o/a', title: state }))
const item = (type: Item['type'], rest: Partial<Item> = {}): Item => ({
  id: type,
  type,
  typeLabel: type,
  state: 'waiting',
  repository: 'o/a',
  title: type,
  reason: '',
  since: '2026-12-14T09:00:00Z',
  holdsUpItems: 0,
  actions: [{ kind: 'look', label: 'Look', confirm: false }],
  ...rest,
})
const issue = { repository: 'o/a', number: 1, url: 'https://github.com/o/a/issues/1' }
const release = item('pr_to_merge', { actions: [{ kind: 'review_release', label: 'Review', confirm: true }] })
const merge = { kind: 'merge', label: 'Merge', confirm: true } as const
const risky = item('pr_to_merge', { risk: { level: 'high', reason: 'Changes CI' }, actions: [merge] })

interface Case {
  name: string
  station: Station['station']
  crates?: Station['crates']
  read?: Partial<Read>
  says: (string | undefined)[]
}

const cases: Case[] = [
  {
    name: 'a mock waits for new work',
    station: 'new_work',
    read: { items: [item('mock_to_check'), item('plan_to_approve')] },
    says: ['Mock to check', 'Then an Initiative'],
  },
  {
    name: 'new work waits by type',
    station: 'new_work',
    read: { items: [item('decision_to_make'), item('plan_to_approve')] },
    says: ['1 question, 1 plan to read', 'Then an Initiative'],
  },
  { name: 'no new work waits', station: 'new_work', says: ['No mock to check', 'Then an Initiative'] },
  { name: 'new work without the inbox', station: 'new_work', read: { items: undefined }, says: [undefined, 'Then an Initiative'] },
  {
    name: 'detailing waits and has work to start',
    station: 'detailing',
    crates: crates('waiting', 'idle', 'idle'),
    read: {
      items: [
        item('decision_to_make', { issue, executionId: 'one' }),
        item('plan_to_approve', { issue }),
        item('feature_to_detail', { issue }),
      ],
    },
    says: ['1 question, 1 plan to read', '2 can start when you like'],
  },
  { name: 'every Feature is detailed', station: 'detailing', says: ['No questions', 'Every Feature is detailed'] },
  {
    name: 'detailing is all under way',
    station: 'detailing',
    crates: crates('running'),
    says: ['No questions', undefined],
  },
  {
    name: 'items wait to be queued',
    station: 'backlog',
    read: { items: [item('item_to_queue', { issue })] },
    says: ['To read and queue', 'You vouch for the text'],
  },
  { name: 'items are queued', station: 'backlog', read: { queuedItems: 6 }, says: ['Nothing to read', '6 items queued'] },
  { name: 'nothing is queued', station: 'backlog', says: ['Nothing to read', 'Nothing to queue'] },
  { name: 'the backlog without the inbox', station: 'backlog', read: { items: undefined }, says: [] },
  {
    name: 'a slot is free',
    station: 'build',
    crates: crates('running', 'stopped', 'stopped'),
    says: ['Running, 1 slot free', '2 items stopped'],
  },
  {
    name: 'no slot is free',
    station: 'build',
    crates: crates('running'),
    read: { freeSlots: 0 },
    says: ['All slots running', 'No item stopped'],
  },
  { name: 'nothing is built', station: 'build', says: ['Nothing running here', 'No item stopped'] },
  {
    name: 'nothing is built in the chosen repositories',
    station: 'build',
    crates: crates('stopped'),
    read: { narrowed: true, freeSlots: 2 },
    says: ['Nothing running here', '2 slots free'],
  },
  {
    name: 'building without dispatch',
    station: 'build',
    crates: crates('running'),
    read: { freeSlots: undefined },
    says: [undefined, 'No item stopped'],
  },
  {
    name: 'reviews need answers',
    station: 'review',
    crates: crates('running', 'running'),
    read: { items: [item('pr_to_settle'), item('pr_to_settle', { state: 'stopped' })] },
    says: ['Need an answer', '2 moving on their own'],
  },
  {
    name: 'one review needs an answer',
    station: 'review',
    read: { items: [item('pr_to_settle')] },
    says: ['Needs an answer', undefined],
  },
  { name: 'no review needs an answer', station: 'review', says: ['No answers needed', undefined] },
  {
    name: 'a release is ready',
    station: 'merge',
    read: { items: [release, risky] },
    says: ['Ready to merge', '1 publishes a release'],
  },
  {
    name: 'a high risk merge is ready',
    station: 'merge',
    read: { items: [risky, item('pr_to_merge')] },
    says: ['Ready to merge', '1 is high risk'],
  },
  {
    name: 'an ordinary merge is ready',
    station: 'merge',
    read: { items: [item('pr_to_merge', { actions: [merge] })] },
    says: ['Ready to merge', undefined],
  },
  { name: 'nothing is ready', station: 'merge', read: { mergedToday: 5 }, says: ['Nothing to merge', '5 merged today'] },
  { name: 'nothing is ready, and the merged are unread', station: 'merge', says: ['Nothing to merge', undefined] },
]

test.each(cases)('$name', ({ station, crates = [], read, says }) => {
  const given: Read = { items: [], freeSlots: 1, queuedItems: 0, narrowed: false, ...read }

  expect(captionOf({ station, crates, count: crates.length }, given)).toEqual(says)
})
