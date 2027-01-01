import './mock-data-label.css'
import { Button, Popover, Typography } from '@vipengele/react-ui'
import { ChevronDown } from 'lucide-react'
import { type RefObject, useState } from 'react'
import { useChangeMockInbox, useInbox } from '../api/queries.ts'
import type { Host } from '../host/index.ts'
import { useHostCall } from './use-host-call.ts'

export function MockDataLabel({ host, anchor }: { host: Host; anchor: RefObject<HTMLElement | null> }) {
  const [open, setOpen] = useState(false)
  const [failure, attempt] = useHostCall()
  const change = useChangeMockInbox(host)
  // GitHub answers or not for every repository alike, so the inbox of all of them tells it.
  const reachable = useInbox(undefined, open).data?.github.reachable

  return (
    // Not modal, because the library gives a modal panel no name: the dialog inside is the named one.
    <Popover
      modal={false}
      placement="bottom-start"
      anchor={anchor}
      open={open}
      onOpenChange={setOpen}
      className="mock-panel"
      content={
        <div role="dialog" aria-label="Mock data">
          <Typography variant="body-sm" className="mock-panel-text">
            The data is made up. Nothing real is read or changed.
          </Typography>
          <div className="mock-panel-actions">
            <Button variant="secondary" onClick={() => change.mutate('arrival')}>
              Something new needs you
            </Button>
            <Button variant="secondary" onClick={() => change.mutate('settlement')}>
              Settle it elsewhere
            </Button>
            <Button variant="secondary" onClick={() => change.mutate('clearance')}>
              Settle everything
            </Button>
            <Button
              variant="secondary"
              disabled={reachable === undefined}
              onClick={() => change.mutate(reachable ? 'outage' : 'recovery')}
            >
              {reachable === false ? 'GitHub answers again' : 'GitHub stops answering'}
            </Button>
            <Button variant="secondary" onClick={() => change.mutate('reset')}>
              Start over
            </Button>
          </div>
          <Button variant="secondary" onClick={() => attempt(() => host.setMockData(false))}>
            Use the real Factory
          </Button>
          {/* Present before it has text, because a screen reader announces a change to it. */}
          <Typography variant="body-sm" role="alert" className="mock-panel-failure">
            {failure || change.error?.message}
          </Typography>
        </div>
      }
    >
      <Button variant="primary" size="sm" className="mock-label" aria-haspopup="dialog" aria-expanded={open}>
        Mock data
        <ChevronDown size={14} aria-hidden="true" />
      </Button>
    </Popover>
  )
}
