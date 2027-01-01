import type { UseMutationResult } from '@tanstack/react-query'
import { Button, Typography } from '@vipengele/react-ui'
import { isOpenApiUnexpectedAnswerError } from '@vipengele/ts-core-openapi-client'
import { useRef } from 'react'
import { ActionRefusal, ReadRefusal } from '../api/refusal.tsx'

/** Sends an action unless it is being sent already. `onDone` is called once it succeeded. */
export function useSend<T>({ mutate }: UseMutationResult<void, Error, T>, onDone?: () => void) {
  // Held outside the mutation's state, which is drawn a task later than a second press can come.
  const sending = useRef(false)
  return (variables: T) => {
    if (sending.current) return
    sending.current = true
    mutate(variables, {
      onSuccess: onDone,
      // A task later, once what the answer changed is drawn: until then a press is on what was there before.
      onSettled: () => {
        setTimeout(() => {
          sending.current = false
        })
      },
    })
  }
}

/**
 * Why the action beside it was refused, or what it needs could not be `read`. Present before it has words, so
 * that they are announced.
 */
export function Refusal({
  error,
  read = false,
  onSettings,
}: {
  error: Error | null
  read?: boolean
  onSettings: () => void
}) {
  const Words = read ? ReadRefusal : ActionRefusal
  const problem = error && isOpenApiUnexpectedAnswerError(error) ? error.problem : undefined
  // Both link to Settings through a router, and the panel has none.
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
        error && <Words error={error} />
      )}
    </Typography>
  )
}
