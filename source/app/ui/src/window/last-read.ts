import type { useInbox } from '../api/queries.ts'
import { shownTime } from './shown-time.ts'

/** The line that says when GitHub was last read, from the inbox and from whether the reads beside it failed. */
export function lastRead(inbox: ReturnType<typeof useInbox>, coveredFailed: boolean, connectionFailed: boolean) {
  if (!inbox.data) {
    return inbox.isError || coveredFailed ? 'The Factory cannot be reached. Try again' : 'Reading…'
  }
  const { readAt, reachable } = inbox.data.github
  // The last attempt stands for now: it is seconds old, and each one draws this line again.
  const at = shownTime(new Date(readAt), new Date(Math.max(inbox.dataUpdatedAt, inbox.errorUpdatedAt)))
  if (inbox.isError || coveredFailed || connectionFailed) return `Not updated since ${at}`
  return reachable ? `Up to date, ${at}` : `GitHub is not answering, as of ${at}`
}
