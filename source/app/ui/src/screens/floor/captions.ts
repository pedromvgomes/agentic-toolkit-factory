import type { components } from '../../api/contract.ts'
import { entryOf } from '../../window/counts.ts'
import { counted } from './words.ts'

type InboxItem = components['schemas']['InboxItem']
type Station = components['schemas']['Station']

/** What the captions are written from. What is absent has not been read. */
export interface Read {
  items?: InboxItem[]
  freeSlots?: number
  queuedItems: number
  mergedToday?: number
  narrowed: boolean
}

/** The two lines under a station. A line is absent when there is nothing to say, or its read is missing. */
export type Caption = [first?: string, second?: string]

export const stationNames: Record<Station['station'], string> = {
  new_work: 'New work',
  detailing: 'Detailing',
  backlog: 'Backlog',
  build: 'Build',
  review: 'Review',
  merge: 'Merge',
}

const addresses: Record<Station['station'], string> = {
  new_work: '/new-work',
  detailing: '/detailing',
  backlog: '/backlog',
  build: '/stopped-items',
  review: '/pull-requests',
  merge: '/merge',
}

const slotsFree = (count: number) => `${counted(count, 'slot')} free`

/** What waits for a session's sake, by type: "1 question, 1 plan to read". */
function byType(items: InboxItem[]) {
  const types = [
    ['decision_to_make', 'question', 'questions'],
    ['plan_to_approve', 'plan to read', 'plans to read'],
    ['mock_to_check', 'mock to check', 'mocks to check'],
  ]
  return types
    .flatMap(([type, one, many]) => {
      const count = items.filter((item) => item.type === type).length
      return count === 0 ? [] : [`${count} ${count === 1 ? one : many}`]
    })
    .join(', ')
}

function newWork(waiting: InboxItem[]) {
  if (waiting.some((item) => item.type === 'mock_to_check')) return 'Mock to check'
  return byType(waiting) || 'No mock to check'
}

function readyLine(ready: InboxItem[]) {
  const releases = ready.filter((item) => item.actions.some((action) => action.kind === 'review_release')).length
  if (releases > 0) return `${releases} ${releases === 1 ? 'publishes' : 'publish'} a release`
  const risky = ready.filter((item) => item.risk?.level === 'high').length
  if (risky > 0) return `${risky} ${risky === 1 ? 'is' : 'are'} high risk`
  return undefined
}

/** The things in the inbox that wait for the maintainer at a station. */
export const waitingAt = (station: Station['station'], items: InboxItem[]) =>
  items.filter((item) => entryOf(item) === addresses[station])

export function captionOf({ station, crates }: Station, read: Read): Caption {
  const { freeSlots, narrowed } = read
  const waiting = read.items && waitingAt(station, read.items)
  const inState = (state: Station['crates'][number]['state']) => crates.filter((crate) => crate.state === state).length

  switch (station) {
    case 'new_work':
      return [waiting && newWork(waiting), 'Then an Initiative']
    case 'detailing': {
      const idle = inState('idle')
      return [
        waiting && (byType(waiting) || 'No questions'),
        crates.length === 0 ? 'Every Feature is detailed' : idle > 0 ? `${idle} can start when you like` : undefined,
      ]
    }
    case 'backlog': {
      if (!waiting) return []
      if (waiting.length > 0) return ['To read and queue', 'You vouch for the text']
      const queued = read.queuedItems
      return ['Nothing to read', queued === 0 ? 'Nothing to queue' : `${counted(queued, 'item')} queued`]
    }
    case 'build': {
      const running = inState('running')
      const stopped = inState('stopped')
      const withSlots =
        freeSlots === undefined ? undefined : freeSlots === 0 ? 'All slots running' : `Running, ${slotsFree(freeSlots)}`
      const first = running === 0 ? 'Nothing running here' : withSlots
      if (narrowed && running === 0) return [first, freeSlots === undefined ? undefined : slotsFree(freeSlots)]
      return [first, stopped === 0 ? 'No item stopped' : `${counted(stopped, 'item')} stopped`]
    }
    case 'review': {
      const moving = inState('running')
      return [
        waiting &&
          (waiting.length === 0 ? 'No answers needed' : waiting.length === 1 ? 'Needs an answer' : 'Need an answer'),
        moving === 0 ? undefined : `${moving} moving on ${moving === 1 ? 'its' : 'their'} own`,
      ]
    }
    case 'merge':
      if (!waiting) return []
      if (waiting.length > 0) return ['Ready to merge', readyLine(waiting)]
      return ['Nothing to merge', read.mergedToday === undefined ? undefined : `${read.mergedToday} merged today`]
  }
}
