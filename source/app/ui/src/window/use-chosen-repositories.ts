import { useCoveredRepositories } from '../api/queries.ts'
import { type Choice, effectiveChoice } from './choice.ts'

/** The kept choice among the covered repositories, and the read of those. */
export function useChosenRepositories(kept: Choice) {
  const covered = useCoveredRepositories()
  const rows = covered.data?.repositories.filter((row) => row.covered)
  const names = rows?.map((row) => row.repository)
  return {
    covered,
    rows,
    names,
    chosen: names ? effectiveChoice(kept, names) : null,
    /** Whether `chosen` can be read by: a kept choice narrows only once the covered names are known. */
    known: kept === null || names !== undefined,
  }
}
