import { shownName } from '../../window/choice.ts'

export const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

export const timeOf = (moment: string) => timeFormat.format(new Date(moment))

/** The floor's heading: how many things wait, and when GitHub does not answer, as of when. */
export function headingOf(count: number, narrowed: boolean, github: { readAt: string; reachable: boolean }) {
  const things = count === 0 ? 'Nothing' : counted(count, 'thing')
  if (!github.reachable) {
    return `${things} needed you at ${timeOf(github.readAt)}`
  }
  const need = count <= 1 ? 'needs' : 'need'
  return `${things} ${need} you${narrowed && count > 0 ? ' here' : ''}`
}

/** What is under the heading. `covered` is absent until read, and then there is nothing to say of it. */
export function subtitleOf(count: number, reachable: boolean, chosen: string[] | null, covered?: string[]) {
  if (!reachable) return 'Trying again every 30 seconds'
  if (!covered) return undefined
  const place = !chosen
    ? `Across ${repositoriesOf(covered.length)}`
    : `In ${chosen.length === 1 ? shownName(chosen[0], covered) : repositoriesOf(chosen.length)}`
  return count === 0
    ? `${place}. You will be told when that changes.`
    : `${place}, on the line from request to merge`
}

export const repositoriesOf = (count: number) => `${count} ${count === 1 ? 'repository' : 'repositories'}`

export const itemsOf = (count: number) => counted(count, 'item')

/** How long something had waited when GitHub was read, which is not how long it has waited by the clock. */
export function ageOf(since: string, readAt: string) {
  const minutes = Math.max(0, Math.floor((Date.parse(readAt) - Date.parse(since)) / 60_000))
  if (minutes < 60) return `${minutes} min`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`
  return counted(Math.floor(minutes / (24 * 60)), 'day')
}
