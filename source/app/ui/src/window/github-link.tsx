import { Link, toast } from '@vipengele/react-ui'
import type { components } from '../api/contract.ts'
import type { Host } from '../host/index.ts'
import { shownName } from './choice.ts'
import { useOpenGitHub } from './use-open-github.ts'
import './github-link.css'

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
    // No href: the webview would follow it itself, from a middle click or its context menu, past the host's checks.
    <Link
      as="button"
      type="button"
      className="github-link"
      // The window's focus reads everything again, so nothing waits on the maintainer being back.
      onClick={() => openGitHub(to.url, () => {}).catch((error: Error) => toast(error.message))}
    >
      {shownName(to.repository, covered)}#{to.number}
    </Link>
  )
}
