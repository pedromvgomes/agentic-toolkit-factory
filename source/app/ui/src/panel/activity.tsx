import { useQueryClient } from '@tanstack/react-query'
import { Link, Typography } from '@vipengele/react-ui'
import type { components } from '../api/contract.ts'
import type { Host } from '../host/index.ts'
import { shownTime } from '../window/shown-time.ts'
import { useHostCall } from '../window/use-host-call.ts'
import { useOpenGitHub } from '../window/use-open-github.ts'

type Event = components['schemas']['Event']

const kinds: Record<Event['kind'], { words: string; colour?: string }> = {
  merged: { words: 'Merged', colour: 'panel-type-ready' },
  pull_request_opened: { words: 'PR opened', colour: 'panel-type-ready' },
  stopped: { words: 'Stopped', colour: 'panel-type-stopped' },
  held: { words: 'Held overnight' },
}

/** What happened, newest first, as the server lists it. */
export function Activity({
  host,
  events,
  failed,
}: {
  host: Host
  /** Absent until they are read. */
  events?: Event[]
  failed: boolean
}) {
  const queryClient = useQueryClient()
  const openGitHub = useOpenGitHub(host)
  const [failure, attempt] = useHostCall()

  if (!events) {
    return <p className="panel-row panel-quiet">{failed ? 'The Factory cannot be reached.' : 'Reading…'}</p>
  }
  // A server newer than the app lists kinds that the app has no words for.
  const known = events.filter((event) => Object.hasOwn(kinds, event.kind))
  const unreachable = failed && <p className="panel-row panel-quiet">The Factory cannot be reached.</p>
  if (known.length === 0) {
    return (
      <>
        {unreachable}
        <p className="panel-row panel-quiet">Nothing recent.</p>
      </>
    )
  }
  const now = new Date()
  const open = (url: string) => void attempt(() => openGitHub(url, () => void queryClient.invalidateQueries()))

  return (
    <>
      <Typography variant="body-sm" role="alert" className="panel-failure">
        {failure}
      </Typography>
      {unreachable}
      <ul className="panel-list">
        {known.map((event) => (
          <Row key={event.id} event={event} now={now} onReference={open} />
        ))}
      </ul>
    </>
  )
}

function Row({ event, now, onReference }: { event: Event; now: Date; onReference: (url: string) => void }) {
  const { words, colour = '' } = kinds[event.kind]
  const ref = event.kind === 'stopped' ? event.issue : event.kind === 'held' ? undefined : event.pullRequest
  const reason = event.kind === 'stopped' ? event.reason : undefined
  // A stopped event with no issue still says which repository it is in.
  const where = ref ? (
    // No href: the webview's context menu can follow one, past the host's check of the address.
    <Link as="button" type="button" className="panel-link" onClick={() => onReference(ref.url)}>
      {ref.repository}#{ref.number}
    </Link>
  ) : (
    event.kind === 'stopped' && event.repository
  )

  return (
    <li className="panel-row">
      <p>
        <span className="panel-quiet">{shownTime(new Date(event.at), now)}</span>{' '}
        <span className={`panel-kind ${colour}`}>{words}</span>
        {' · '}
        {event.kind === 'held'
          ? `${event.count} new ${event.count === 1 ? 'entry' : 'entries'} during quiet hours`
          : event.title}
      </p>
      {(reason || where) && (
        <p className="panel-quiet">
          {reason}
          {reason && where && ' · '}
          {where}
        </p>
      )}
    </li>
  )
}
