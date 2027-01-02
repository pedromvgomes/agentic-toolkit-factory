import { Button, SegmentedControl, Typography } from '@vipengele/react-ui'
import { CircleAlert, CircleCheck, OctagonX } from 'lucide-react'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useNavigate } from 'react-router'
import type { components } from '../../api/contract.ts'
import type { InboxOrder } from '../../api/queries.ts'
import type { Host } from '../../host/index.ts'
import { orangeButtonClass } from '../../theme/index.ts'
import { entryOf } from '../../window/counts.ts'
import { timeSince } from '../../window/time-since.ts'
import { Reference } from './reference.tsx'
import { itemsOf } from './words.ts'

type InboxItem = components['schemas']['InboxItem']

/** How many rows show before the rest are asked for. */
const first = 8

const orders: { value: InboxOrder; label: string }[] = [
  { value: 'most_blocking', label: 'Most blocking first' },
  { value: 'oldest', label: 'Oldest first' },
]

interface NeedsListProps {
  host: Host
  items: InboxItem[]
  /** When GitHub was read, which is when each wait is measured, and not by the clock. */
  readAt: string
  covered: string[]
  order: InboxOrder
  onOrderChange: (order: InboxOrder) => void
  /** Whether GitHub is not answering, which leaves the rows readable and their actions waiting. */
  offline: boolean
  /** The name of the station the items are filtered to. */
  station?: string
  onShowEvery: () => void
}

/** What needs the maintainer, in the order the server gives it. */
export function NeedsList({ host, items, readAt, covered, order, onOrderChange, offline, station, onShowEvery }: NeedsListProps) {
  const [all, setAll] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  const shown = all ? items : items.slice(0, first)

  function showAll() {
    flushSync(() => setAll(true))
    // The focus would go with the button, so it moves to the first row that appeared, or to its button.
    const row = list.current?.children[first] as HTMLElement | undefined
    ;(row?.querySelector<HTMLElement>('.floor-action:enabled') ?? row)?.focus()
  }

  return (
    <section className="floor-needs" aria-labelledby="floor-needs-heading">
      <div className="floor-needs-header">
        <Typography variant="body-lg" as="h2" weight="bold" id="floor-needs-heading" className="floor-needs-heading">
          {station ? `Needs you in ${station}` : 'Needs you'} <span className="count">{items.length}</span>
        </Typography>
        {station && (
          <Button variant="secondary" className="floor-show-every" onClick={onShowEvery}>
            Show every station
          </Button>
        )}
        <SegmentedControl
          aria-label="Order"
          options={orders}
          value={order}
          onChange={(value) => onOrderChange(value as InboxOrder)}
        />
      </div>
      {station && items.length === 0 && (
        <Typography variant="body-sm" className="floor-none">
          Nothing in {station} needs you.
        </Typography>
      )}
      <ul className="floor-rows" ref={list}>
        {shown.map((item, index) => (
          <Row
            key={item.id}
            host={host}
            item={item}
            readAt={readAt}
            covered={covered}
            top={index === 0}
            offline={offline}
          />
        ))}
      </ul>
      {items.length > shown.length && (
        <Button variant="secondary" className="floor-more" onClick={showAll}>
          Show the other {items.length - shown.length}
        </Button>
      )}
    </section>
  )
}

// Each state has a shape of its own, so it is told without the colour.
const icons = { waiting: CircleAlert, stopped: OctagonX, ready: CircleCheck }

interface RowProps {
  host: Host
  item: InboxItem
  readAt: string
  covered: string[]
  top: boolean
  offline: boolean
}

function Row({ host, item, readAt, covered, top, offline }: RowProps) {
  const navigate = useNavigate()
  const Icon = icons[item.state]
  const entry = entryOf(item)
  const [action] = item.actions
  const label = action.confirm ? `${action.label}…` : action.label
  // Orange asks for the maintainer, and a button that cannot be pressed asks for nothing.
  const orange = top && !offline

  return (
    <li className={top ? 'floor-row floor-row-top' : 'floor-row'} tabIndex={-1}>
      <span className={`floor-type floor-type-${item.state}`}>
        <Icon size={18} aria-hidden="true" />
        {item.typeLabel}
      </span>
      <div className="floor-what">
        <span className="floor-title">{item.title}</span>
        <span className="floor-why">
          <Reference host={host} item={item} covered={covered} />, {item.reason}, waited{' '}
          {timeSince(item.since, Date.parse(readAt))}
          {item.holdsUpItems > 0 && `, holds up ${itemsOf(item.holdsUpItems)}`}
        </span>
      </div>
      {entry && (
        <Button
          variant={orange ? 'primary' : 'secondary'}
          className={orange ? `floor-action ${orangeButtonClass}` : 'floor-action'}
          disabled={offline}
          // Several rows have the same label, so the name says which.
          aria-label={`${label}, ${item.title}`}
          onClick={() => navigate(entry)}
        >
          {label}
        </Button>
      )}
    </li>
  )
}
