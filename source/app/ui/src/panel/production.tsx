import { Button, Progress } from '@vipengele/react-ui'
import { Pause } from 'lucide-react'
import { useState } from 'react'
import type { components } from '../api/contract.ts'
import { useSetDispatchPause } from '../api/queries.ts'
import { timeSince } from '../window/time-since.ts'
import { Refusal, useSend } from './action.tsx'
import { StopDialog } from './dialogs.tsx'

type Execution = components['schemas']['Execution']
type Dispatch = components['schemas']['Dispatch']

const actions = { detail: 'Detailing', plan: 'Planning', implement: 'Implementing', review: 'Reviewing' }

/** How far a running Execution is, and for how long it has run. */
function progressOf({ progress, startedAt }: Execution) {
  const tasks = progress?.tasks
  return {
    step: tasks ? `${tasks.done}/${tasks.total} tasks` : progress?.summary,
    time: startedAt && timeSince(startedAt, Date.now()),
  }
}

/** One card for each slot, and one for each Execution that runs beyond them. */
export function Slots({ dispatch, running, queued }: { dispatch?: Dispatch; running?: Execution[]; queued?: Execution[] }) {
  if (!dispatch || !running || !queued) return null
  const free = Math.max(0, dispatch.slots.total - running.length)
  return (
    <ul className="panel-slots" aria-label="Slots">
      {running.map((execution) => {
        const issue = execution.item ?? execution.feature ?? execution.initiative
        const name = issue ? `#${issue.number} ${execution.title}` : execution.title
        const { step, time } = progressOf(execution)
        return (
          <li key={execution.id} className="panel-slot">
            <span className="panel-slot-name" title={name}>
              {name}
            </span>
            {/* A long step is cut short, and the time stays. */}
            <span className="panel-slot-line panel-slot-progress">
              {step && <span className="panel-slot-step">{step}</span>}
              {time && <span>{step ? ` · ${time}` : time}</span>}
            </span>
          </li>
        )
      })}
      {Array.from({ length: free }, (_, slot) => (
        <li key={slot} className="panel-slot">
          <span className="panel-slot-name">Free</span>
          <span className="panel-slot-line">{queued.length} queued</span>
        </li>
      ))}
    </ul>
  )
}

/** Why a queued Execution waits, in words. */
function waits({ queue }: Execution, dispatch: Dispatch) {
  const heldBy = queue?.heldBy
  if (!heldBy) return 'nothing holds it'
  const harness = dispatch.harnesses.find((each) => each.harness === heldBy.harness)?.label ?? heldBy.harness
  switch (heldBy.kind) {
    case 'no_slot':
      return 'waits for a slot'
    case 'no_lease':
      return `waits for a ${harness} lease`
    case 'dispatch_paused':
      return 'waits while dispatch is paused'
    case 'harness_paused':
      return `waits while ${harness} is paused`
    default:
      return `waits: ${String(heldBy.kind)}`
  }
}

export function Production({
  dispatch,
  running,
  queued,
  failed,
  onSettings,
}: {
  dispatch?: Dispatch
  running?: Execution[]
  queued?: Execution[]
  failed: boolean
  onSettings: () => void
}) {
  const pause = useSetDispatchPause()
  const setPause = useSend(pause)
  // The Execution as its button was pressed. Held here and not in the row, which goes when the Execution ends.
  const [stopping, setStopping] = useState<{ execution: Execution; opener: HTMLElement }>()
  if (!dispatch || !running || !queued) {
    return <p className="panel-row panel-quiet">{failed ? 'The Factory cannot be reached.' : 'Reading…'}</p>
  }
  const { total } = dispatch.slots
  const free = Math.max(0, total - running.length)
  const next = [...queued].sort((a, b) => (a.queue?.position ?? 0) - (b.queue?.position ?? 0))
  return (
    <>
      <div className="panel-section panel-section-bar">
        <h2>
          Running · {running.length} of {total}
        </h2>
        <Button
          variant="ghost"
          size="sm"
          aria-disabled={pause.isPending}
          onClick={() => setPause(!dispatch.pause)}
        >
          {dispatch.pause ? 'Resume dispatch' : 'Pause dispatch'}
        </Button>
      </div>
      <Refusal error={pause.error} onSettings={onSettings} />
      <ul className="panel-list">
        {running.map((execution) => (
          <li key={execution.id} className="panel-row">
            <div className="panel-running">
              <p className="panel-name">{execution.title}</p>
              <Button
                variant="secondary"
                size="sm"
                aria-label={`Stop: ${execution.title}`}
                onClick={({ currentTarget: opener }) => setStopping({ execution, opener })}
              >
                Stop
              </Button>
            </div>
            <p className="panel-quiet">
              {[actions[execution.action], ...Object.values(progressOf(execution))].filter(Boolean).join(' · ')}
            </p>
            {/* With no count of tasks, the bar says only that work goes on. */}
            <Progress
              size="sm"
              aria-label={`Progress of ${execution.title}`}
              value={execution.progress?.tasks?.done}
              max={execution.progress?.tasks?.total}
            />
          </li>
        ))}
      </ul>
      <p className="panel-row panel-quiet">
        {free === 0 ? 'No slot free' : `${free} ${free === 1 ? 'slot' : 'slots'} free`}
      </p>
      {dispatch.pause && (
        <div className="panel-row">
          <p className="panel-name panel-paused">
            <Pause size={14} aria-hidden="true" />
            Paused
          </p>
          <p className="panel-quiet">{dispatch.pause.reason}</p>
        </div>
      )}
      <h2 className="panel-section">Next</h2>
      {next.length === 0 ? (
        <p className="panel-row panel-quiet">Nothing is queued.</p>
      ) : (
        <ol className="panel-list">
          {next.map((execution) => (
            <li key={execution.id} className="panel-row">
              <p className="panel-name">{execution.title}</p>
              <p className="panel-quiet">Queued · {waits(execution, dispatch)}</p>
            </li>
          ))}
        </ol>
      )}
      {stopping && <StopDialog {...stopping} onClose={() => setStopping(undefined)} onSettings={onSettings} />}
    </>
  )
}
