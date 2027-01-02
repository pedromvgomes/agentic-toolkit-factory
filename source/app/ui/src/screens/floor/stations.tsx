import { Typography } from '@vipengele/react-ui'
import { Check, X } from 'lucide-react'
import type { ReactNode } from 'react'
import type { components } from '../../api/contract.ts'
import type { useSummary } from '../../api/queries.ts'
import { ReadRefusal } from '../../api/refusal.tsx'
import { captionOf, type Read, stationNames } from './captions.ts'

export type Station = components['schemas']['Station']
type Crate = components['schemas']['Crate']

// Each state has a shape of its own, so it is told without the colour: running is plain, idle hollow.
const glyphs: Record<Crate['state'], ReactNode> = {
  waiting: '!',
  stopped: <X size={14} strokeWidth={3} />,
  ready: <Check size={14} strokeWidth={3} />,
  running: null,
  idle: null,
}

interface StationsProps {
  summary: ReturnType<typeof useSummary>
  items?: Read['items']
  dispatch?: components['schemas']['Dispatch']
  mergedToday?: number
  narrowed: boolean
  /** The station the list is filtered to. */
  picked?: Station['station']
  onPick: (station?: Station['station']) => void
}

/** The six stations of the line with their crates, as the summary places them. A press on one filters the list. */
export function Stations({ summary, items, dispatch, mergedToday, narrowed, picked, onPick }: StationsProps) {
  const data = summary.data
  const failure = summary.error && (
    <div className="floor-stations-failure">
      <Typography variant="body-sm" role="alert">
        <ReadRefusal error={summary.error} />
      </Typography>
    </div>
  )
  if (!data) return failure
  const freeSlots = dispatch?.slots.free
  const read = { items, freeSlots, queuedItems: data.backlogItems.queued, mergedToday, narrowed }

  return (
    <>
      {failure}
      <div className="floor-stations">
        {data.stations.map((station) => {
          const [first, second] = captionOf(station, read)
          const name = stationNames[station.station]
          const pressed = station.station === picked
          return (
            <div className="floor-station" role="group" aria-label={name} key={station.station}>
              <div className="floor-station-head">
                <span className={station.count === 0 ? 'floor-station-count count' : 'floor-station-count'}>
                  {station.count}
                </span>
                {/* Its box is stretched over the whole station, so a press anywhere on it counts. */}
                <button
                  type="button"
                  className="floor-station-name floor-station-pick"
                  aria-label={`Filter by ${name}`}
                  aria-pressed={pressed}
                  onClick={() => onPick(pressed ? undefined : station.station)}
                >
                  {name}
                </button>
              </div>
              <Crates crates={station.crates} free={station.station === 'build' ? (freeSlots ?? 0) : 0} />
              <div className="floor-station-caption">
                {first && <span className="floor-title">{first}</span>}
                {second && <span className="floor-why">{second}</span>}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

/** A station's crates, with a box for each free slot after what runs. */
function Crates({ crates, free }: { crates: Crate[]; free: number }) {
  const boxes = crates.map(({ state, title, repository, issue, pullRequest, executionId }) => (
    <span
      key={`${repository} ${pullRequest?.number ?? issue?.number ?? executionId}`}
      className={`floor-crate floor-crate-${state}`}
      role="img"
      aria-label={`${title}, ${state}`}
    >
      {glyphs[state]}
    </span>
  ))
  const slots = Array.from({ length: free }, (_, index) => (
    <span key={`free ${index}`} className="floor-crate floor-crate-free" role="img" aria-label="Free slot" />
  ))
  // What has stopped stands last, after the free slots.
  const stopped = crates.findIndex((crate) => crate.state === 'stopped')
  boxes.splice(stopped < 0 ? boxes.length : stopped, 0, ...slots)
  return <div className="floor-crates">{boxes}</div>
}
