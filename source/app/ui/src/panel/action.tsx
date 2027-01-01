import type { UseMutationResult } from '@tanstack/react-query'
import { Button, Typography } from '@vipengele/react-ui'
import { isOpenApiUnexpectedAnswerError } from '@vipengele/ts-core-openapi-client'
import { useRef } from 'react'
import { ActionRefusal } from '../api/refusal.tsx'

/** Sends an action unless it is being sent already. */
export function useSend<T>({ mutate }: UseMutationResult<void, Error, T>) {
  // Held outside the mutation's state, which is drawn a task later than a second press can come.
  const sending = useRef(false)
  return (variables: T) => {
    if (sending.current) return
    sending.current = true
    mutate(variables, {
      onSettled: () => {
        sending.current = false
      },
    })
  }
}

/** Why the action beside it was refused. Present before it has words, so that they are announced. */
export function Refusal({ error, onSettings }: { error: Error | null; onSettings: () => void }) {
  const problem = error && isOpenApiUnexpectedAnswerError(error) ? error.problem : undefined
  // `ActionRefusal` links to Settings through a router, and the panel has none.
  const connect = problem?.code === 'github_not_connected' || problem?.code === 'github_connection_expired'
  return (
    <Typography as="div" variant="body-sm" role="alert" className="panel-failure">
      {connect ? (
        <>
          <p>{String(problem.detail ?? problem.title)}</p>
          <Button variant="secondary" size="sm" onClick={onSettings}>
            Settings
          </Button>
        </>
      ) : (
        error && <ActionRefusal error={error} />
      )}
    </Typography>
  )
}
