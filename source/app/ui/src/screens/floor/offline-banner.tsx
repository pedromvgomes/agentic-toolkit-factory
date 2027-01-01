import { Button, Typography } from '@vipengele/react-ui'
import { TriangleAlert } from 'lucide-react'
import { timeOf } from './words.ts'

/** Says that GitHub is not answering, and as of when what the floor shows was read. */
export function OfflineBanner({ readAt, onTryAgain }: { readAt: string; onTryAgain: () => void }) {
  return (
    <div className="floor-offline">
      <TriangleAlert size={18} aria-hidden="true" />
      <Typography variant="body-sm" role="alert" className="floor-offline-text">
        <strong>GitHub is not answering.</strong> This is the floor as it was at {timeOf(readAt)}. You can read
        everything; answering, queuing and merging wait until it is back.
      </Typography>
      <Button variant="secondary" onClick={onTryAgain}>
        Try again
      </Button>
    </div>
  )
}
