import { Button, Typography } from '@vipengele/react-ui'
import { CircleAlert } from 'lucide-react'
import type { components } from '../../api/contract.ts'
import type { Host } from '../../host/index.ts'
import { shownName } from '../../window/choice.ts'
import { timeSince } from '../../window/time-since.ts'
import { useHostCall } from '../../window/use-host-call.ts'
import { Reference } from './reference.tsx'
import { repositoriesOf } from './words.ts'

interface ElsewhereProps {
  host: Host
  elsewhere: components['schemas']['Elsewhere']
  /** When GitHub was read, which is when the wait is measured, and not by the clock. */
  readAt: string
  covered: string[]
  /** Clears the choice of repositories. Rejects as the host does. */
  onShowAll: () => Promise<void>
}

/** What needs the maintainer in the repositories the choice leaves out. */
export function Elsewhere({ host, elsewhere, readAt, covered, onShowAll }: ElsewhereProps) {
  const [failure, attempt] = useHostCall()
  const { needsYou, mostBlocking, repositories } = elsewhere
  const waiting = repositories.filter((row) => row.needsYou > 0)
  const place = waiting.length === 1 ? shownName(waiting[0].repository, covered) : repositoriesOf(waiting.length)

  return (
    <div className="floor-elsewhere">
      <CircleAlert size={18} aria-hidden="true" />
      <div className="floor-what">
        <span className="floor-title">
          {needsYou} more {needsYou === 1 ? 'needs' : 'need'} you in {place}
        </span>
        <span className="floor-why">
          Most blocking: {mostBlocking.typeLabel}, <Reference host={host} item={mostBlocking} covered={covered} />,
          waiting for {timeSince(mostBlocking.since, Date.parse(readAt))}
        </span>
        {/* Present before it has text, because a screen reader announces a change to it. */}
        <Typography variant="body-sm" role="alert" className="floor-failure">
          {failure}
        </Typography>
      </div>
      <Button variant="secondary" onClick={() => attempt(onShowAll)}>
        Show all
      </Button>
    </div>
  )
}
