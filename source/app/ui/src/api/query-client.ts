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
    // An action that succeeded stays pending until what is shown is read again, so that nothing offers it on
    // an answer from before it. One whose `meta` has `closesAtOnce`, and a refused one, is done without waiting.
    mutationCache: new MutationCache({
      onError,
      onSettled: (_data, error, _variables, _onMutateResult, mutation) => {
        const reads = client.invalidateQueries()
        return error || mutation.meta?.closesAtOnce ? undefined : reads
      },
    }),
    defaultOptions: {
      // The daemon is on this computer, so it is called without a network too, and a failure shows at once.
      queries: { networkMode: 'always', retry: false, refetchInterval: 30_000 },
      mutations: { networkMode: 'always' },
    },
  })
  return client
}
