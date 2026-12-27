import './mock-data-label.css'
import { Button, Popover, Typography } from '@vipengele/react-ui'
import { ChevronDown } from 'lucide-react'
import { type RefObject, useState } from 'react'
import type { Host } from '../host/index.ts'
import { useHostCall } from './use-host-call.ts'

export function MockDataLabel({ host, anchor }: { host: Host; anchor: RefObject<HTMLElement | null> }) {
  const [open, setOpen] = useState(false)
  const [failure, attempt] = useHostCall()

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
          <Button variant="secondary" onClick={() => attempt(() => host.setMockData(false))}>
            Use the real Factory
          </Button>
          {/* Present before it has text, because a screen reader announces a change to it. */}
          <Typography variant="body-sm" role="alert" className="mock-panel-failure">
            {failure}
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
