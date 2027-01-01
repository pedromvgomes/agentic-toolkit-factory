import { focusManager, MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { isOpenApiUnexpectedAnswerError } from '@vipengele/ts-core-openapi-client'

// The library's own listener hears only a change of visibility, and a window behind the browser stays
// visible, so the window's focus counts too.
focusManager.setEventListener((changed) => {
  const listener = () => changed()
  window.addEventListener('focus', listener)
  window.addEventListener('visibilitychange', listener)
  return () => {
    window.removeEventListener('focus', listener)
    window.removeEventListener('visibilitychange', listener)
  }
})

/** Whether an answer says that nobody is signed in, or that the account is not allowed. */
function refusesAccount(error: Error): boolean {
  if (!isOpenApiUnexpectedAnswerError(error)) return false
  const code = error.problem?.code
  return error.status === 401 || (error.status === 403 && (code === 'forbidden' || code === 'account_not_allowed'))
}

/**
 * The store of answers. An answer is read again every 30 seconds while the window is visible, when the
 * window gets the focus and after an action. `onRefused` is called on an answer that refuses the account.
 */
export function createQueryClient(onRefused?: () => void): QueryClient {
  const onError = (error: Error) => {
    if (refusesAccount(error)) onRefused?.()
  }
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    // Not returned, because an action is done once it is answered: returned, the slowest read would hold up what
    // comes after the action. Its hook puts into the store what the action changed.
    mutationCache: new MutationCache({ onError, onSettled: () => void client.invalidateQueries() }),
    defaultOptions: {
      // The daemon is on this computer, so it is called without a network too, and a failure shows at once.
      queries: { networkMode: 'always', retry: false, refetchInterval: 30_000 },
      mutations: { networkMode: 'always' },
    },
  })
  return client
}
