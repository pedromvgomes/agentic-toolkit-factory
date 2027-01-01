import { useQueryClient } from '@tanstack/react-query'
import { Button, Link, Typography } from '@vipengele/react-ui'
import { Check, Circle, X } from 'lucide-react'
import type { components } from '../api/contract.ts'
import type { Host } from '../host/index.ts'
import { entryOf } from '../window/counts.ts'
import { useHostCall } from '../window/use-host-call.ts'
import { useOpenGitHub } from '../window/use-open-github.ts'

type InboxItem = components['schemas']['InboxItem']

// A shape beside each colour, so that a state is told without colour.
const marks = {
  waiting: <Circle size={10} fill="currentColor" aria-hidden="true" />,
  stopped: <X size={14} strokeWidth={3} aria-hidden="true" />,
  ready: <Check size={14} strokeWidth={3} aria-hidden="true" />,
}

export function NeedsYou({
  host,
  items,
  onOpen,
}: {
  host: Host
  /** Absent until they are read. */
  items?: InboxItem[]
  onOpen: (route: string) => void
}) {
  const queryClient = useQueryClient()
  const openGitHub = useOpenGitHub(host)
  const [failure, attempt] = useHostCall()

  if (!items) return <p className="panel-row panel-quiet">Reading…</p>
  const newestFirst = [...items].sort((a, b) => Date.parse(b.since) - Date.parse(a.since))

  return (
    <>
      <Typography variant="body-sm" role="alert" className="panel-failure">
        {failure}
      </Typography>
      <ul className="panel-list">
        {newestFirst.map((item) => {
          const route = entryOf(item)
          const action = item.actions[0]
          const ref = item.pullRequest ?? item.issue
          const title = item.headline ?? item.title
          return (
            <li key={item.id} className="panel-row panel-item">
              <div className="panel-item-text">
                <p className={`panel-type panel-type-${item.state}`}>
                  {marks[item.state]}
                  {item.typeLabel}
                </p>
                <p className="panel-name">{title}</p>
                <p className="panel-quiet">
                  {ref ? (
                    // No href: the webview's context menu can follow one, past the host's check of the address.
                    <Link
                      as="button"
                      type="button"
                      className="panel-link"
                      onClick={() => void attempt(() => openGitHub(ref.url, () => void queryClient.invalidateQueries()))}
                    >
                      {ref.repository}#{ref.number}
                    </Link>
                  ) : (
                    item.repository
                  )}
                  , {item.reason}
                </p>
              </div>
              {route && action && (
                <Button variant="secondary" aria-label={`${action.label}: ${title}`} onClick={() => onOpen(route)}>
                  {action.label}
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}
