import { Typography } from '@vipengele/react-ui'
import { Link as RouterLink } from 'react-router'
import type { components } from '../../api/contract.ts'
import type { useDispatch, useRunningExecutions } from '../../api/queries.ts'
import { ReadRefusal } from '../../api/refusal.tsx'
import type { Host } from '../../host/index.ts'
import { shownName } from '../../window/choice.ts'
import { GitHubLink } from '../../window/github-link.tsx'
import { counted, repositoriesOf } from './words.ts'

type Execution = components['schemas']['Execution']

interface RunningProps {
  host: Host
  running: ReturnType<typeof useRunningExecutions>
  /** The running Executions of every covered repository, read while a choice narrows the floor. */
  everywhere?: Execution[]
  dispatch: ReturnType<typeof useDispatch>
  chosen: string[] | null
  covered: string[]
  offline: boolean
}

/** What is running in the chosen repositories, and the capacity that every repository shares. */
export function Running({ host, running, everywhere, dispatch, chosen, covered, offline }: RunningProps) {
  const executions = running.data?.executions
  const outside = chosen ? (everywhere?.filter((execution) => !chosen.includes(execution.repository)) ?? []) : []

  return (
    <aside className="floor-running" aria-labelledby="floor-running-heading">
      <Typography variant="body-lg" as="h2" weight="bold" id="floor-running-heading" className="floor-running-heading">
        Running now {executions && <span className="count">{executions.length}</span>}
      </Typography>
      {running.error && (
        <Typography variant="body-sm" role="alert" className="floor-running-text">
          <ReadRefusal error={running.error} />
        </Typography>
      )}
      {executions?.length === 0 && (
        <p className="floor-running-text floor-why">Nothing runs in the repositories you are looking at.</p>
      )}
      {executions && executions.length > 0 && (
        <ul className="floor-runs">
          {executions.map((execution) => (
            <Run key={execution.id} host={host} execution={execution} covered={covered} />
          ))}
        </ul>
      )}
      <div className="floor-capacity">
        {offline ? (
          <p className="floor-why">Runs go on inside the Factory while GitHub is away. Their pushes wait.</p>
        ) : (
          <>
            {dispatch.error && (
              <Typography variant="body-sm" role="alert">
                <ReadRefusal error={dispatch.error} />
              </Typography>
            )}
            {dispatch.data && (
              <>
                <Typography variant="body-md" as="h3" weight="bold">
                  {chosen ? 'Capacity, all repositories' : 'Capacity'}
                </Typography>
                <p className="floor-why">{capacityOf(dispatch.data, outside, covered)}</p>
              </>
            )}
          </>
        )}
      </div>
    </aside>
  )
}

function capacityOf({ slots, harnesses }: components['schemas']['Dispatch'], outside: Execution[], covered: string[]) {
  const sentences = []
  if (outside.length > 0) {
    const repositories = [...new Set(outside.map((execution) => execution.repository))]
    const place = repositories.length === 1 ? shownName(repositories[0], covered) : repositoriesOf(repositories.length)
    sentences.push(`${counted(outside.length, 'item')} ${outside.length === 1 ? 'runs' : 'run'} in ${place}.`)
  }
  sentences.push(`${counted(slots.free, 'slot')} free.`)
  const leases = harnesses.map(
    ({ label, leases }, index) =>
      `${label}${index === 0 ? ' holds' : ''} ${leases.held} of ${leases.total}${index === 0 ? ' leases' : ''}`,
  )
  if (leases.length > 0) sentences.push(`${leases.join(', ')}.`)
  return sentences.join(' ')
}

interface RunProps {
  host: Host
  execution: Execution
  covered: string[]
}

function Run({ host, execution, covered }: RunProps) {
  const { title, item, feature, repository, progress } = execution
  const to = item ?? feature

  return (
    <li className="floor-run">
      <RouterLink to="/executions" className="floor-title floor-run-title">
        {title}
      </RouterLink>
      <span className="floor-why">
        {to ? <GitHubLink host={host} to={to} covered={covered} /> : shownName(repository, covered)}
      </span>
      {progress?.tasks && <Tasks {...progress.tasks} />}
      {progress && <span className="floor-run-summary">{progress.summary}</span>}
    </li>
  )
}

/** A bar of one segment for each task: done, the one under way, and those to come. */
function Tasks({ done, total }: { done: number; total: number }) {
  return (
    <span className="floor-tasks" role="img" aria-label={`${done} of ${total} tasks done`}>
      {Array.from({ length: total }, (_, index) => (
        <span
          key={index}
          className={index < done ? 'floor-task floor-task-done' : index === done ? 'floor-task floor-task-current' : 'floor-task'}
        />
      ))}
    </span>
  )
}
