import type { components } from '../../api/contract.ts'
import type { Host } from '../../host/index.ts'
import { shownName } from '../../window/choice.ts'
import { GitHubLink } from '../../window/github-link.tsx'

interface ReferenceProps {
  host: Host
  item: components['schemas']['InboxItem']
  covered: string[]
}

/** What an inbox item is about: its pull request or issue, or else the name of its repository. */
export function Reference({ host, item, covered }: ReferenceProps) {
  const to = item.pullRequest ?? item.issue
  return to ? <GitHubLink host={host} to={to} covered={covered} /> : shownName(item.repository, covered)
}
