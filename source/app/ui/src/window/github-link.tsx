import { Link, toast } from '@vipengele/react-ui'
import type { components } from '../api/contract.ts'
import type { Host } from '../host/index.ts'
import { shownName } from './choice.ts'
import { useOpenGitHub } from './use-open-github.ts'

interface GitHubLinkProps {
  host: Host
  /** An issue or a pull request. */
  to: components['schemas']['IssueRef']
  /** The covered repositories, by which the repository's name is shortened. */
  covered: string[]
}

/** An issue or pull request by repository and number, which the host opens on GitHub. */
export function GitHubLink({ host, to, covered }: GitHubLinkProps) {
  const openGitHub = useOpenGitHub(host)
  return (
    <Link
      href={to.url}
      onClick={(event) => {
        event.preventDefault()
        // The window's focus reads everything again, so nothing waits on the maintainer being back.
        openGitHub(to.url, () => {}).catch((error: Error) => toast(error.message))
      }}
    >
      {shownName(to.repository, covered)}#{to.number}
    </Link>
  )
}
