/** A choice of repositories by name, or `null` for all. */
export type Choice = string[] | null

const unlessEmptyOrAll = (names: string[], covered: string[]): Choice =>
  names.length === 0 || names.length === covered.length ? null : names

/** The kept choice among the covered repositories. A kept name that is not covered is ignored. */
export const effectiveChoice = (kept: Choice, covered: string[]): Choice =>
  kept && unlessEmptyOrAll(covered.filter((name) => kept.includes(name)), covered)

/** The choice after the box of one repository is pressed. */
export const toggled = (chosen: Choice, covered: string[], pressed: string): Choice =>
  unlessEmptyOrAll(
    covered.filter((name) => (chosen ?? covered).includes(name) !== (name === pressed)),
    covered,
  )

const withoutOwner = (name: string) => name.slice(name.indexOf('/') + 1)

/** A repository's name without its owner, unless two covered ones would then read the same. */
export const shownName = (name: string, covered: string[]): string =>
  covered.filter((other) => withoutOwner(other) === withoutOwner(name)).length > 1 ? name : withoutOwner(name)
