import { focusManager, MutationCache, QueryClient } from '@tanstack/react-query'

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

/**
 * The store of answers. An answer is read again every 30 seconds while the window is visible, when the
 * window gets the focus and after an action.
 */
export function createQueryClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    mutationCache: new MutationCache({ onSettled: () => client.invalidateQueries() }),
    defaultOptions: {
      // The daemon is on this computer, so it is called without a network too, and a failure shows at once.
      queries: { networkMode: 'always', retry: false, refetchInterval: 30_000 },
      mutations: { networkMode: 'always' },
    },
  })
  return client
}
