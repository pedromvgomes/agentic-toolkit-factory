import type { components } from '../api/contract.ts'

type InboxItem = components['schemas']['InboxItem']

/** The address of the entry that counts a thing in the inbox, or nothing for a type the app does not know. */
export function entryOf({ type, issue, executionId }: InboxItem): string | undefined {
  switch (type) {
    case 'decision_to_make':
      if (!issue) return '/new-work'
      return executionId ? '/detailing' : '/stopped-items'
    case 'plan_to_approve':
    case 'mock_to_check':
      return issue ? '/detailing' : '/new-work'
    case 'feature_to_detail':
      return '/detailing'
    case 'stopped_item':
      return '/stopped-items'
    case 'item_to_queue':
      return '/backlog'
    case 'pr_to_settle':
      return '/pull-requests'
    case 'pr_to_merge':
      return '/merge'
  }
}

/** How many things wait at each entry's address. An entry with nothing waiting is absent. */
export function countsByEntry(items: InboxItem[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const item of items) {
    const entry = entryOf(item)
    if (entry) counts.set(entry, (counts.get(entry) ?? 0) + 1)
  }
  return counts
}

export const needYou = (count: number) => `${count} ${count === 1 ? 'needs' : 'need'} you`
