import { focusManager, useMutation, type UseMutationResult } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { browserHost, type Host } from '../host/index.ts'
import { ApiProvider } from './provider.tsx'
import {
  type InboxOrder,
  useCoverRepository,
  useCoveredRepositories,
  useDispatch,
  useEndGitHubConnection,
  useExecutions,
  useGitHubConnection,
  useInbox,
  useMergedToday,
  useNotificationSettings,
  useSetQuietHours,
  useSummary,
  useUncoverRepository,
} from './queries.ts'

afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
})

const address = 'http://127.0.0.1:5000'
const daemon = (credential?: string): Host => ({
  ...browserHost(),
  connection: async () => ({ address, credential }),
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const fetchOf = (answer: () => Response = () => json({ status: 'connected' })) =>
  vi.fn(async (_request: string | URL | Request, _init?: RequestInit) => answer())

function render<T>(hook: () => T, host: Host, fetch: ReturnType<typeof fetchOf>) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiProvider host={host} fetch={fetch}>
      {children}
    </ApiProvider>
  )
  return renderHook(hook, { wrapper })
}

/** The requests sent, as `fetch` would send them. */
const requests = (fetch: ReturnType<typeof fetchOf>) => fetch.mock.calls.map(([input, init]) => new Request(input, init))

test.each([
  { name: 'a credential', credential: 'secret', header: 'Bearer secret' },
  { name: 'no credential', credential: undefined, header: null },
])('a daemon with $name gets that authorization', async ({ credential, header }) => {
  const fetch = fetchOf()
  const { result } = render(useGitHubConnection, daemon(credential), fetch)

  await waitFor(() => expect(result.current.data).toEqual({ status: 'connected' }))

  expect(requests(fetch).map((request) => [request.url, request.headers.get('authorization')])).toEqual([
    [`${address}/api/v1/github/connection`, header],
  ])
})

test.each<{ name: string; hook: () => { isSuccess: boolean }; path: string }>([
  { name: 'the inbox of every repository', hook: () => useInbox(), path: '/api/v1/inbox' },
  {
    name: 'the inbox of the chosen repositories',
    hook: () => useInbox(['a', 'b']),
    path: `/api/v1/inbox?${new URLSearchParams([
      ['repository', 'a'],
      ['repository', 'b'],
    ])}`,
  },
  {
    name: 'the inbox oldest first',
    hook: () => useInbox(['a'], true, 'oldest'),
    path: `/api/v1/inbox?${new URLSearchParams({ repository: 'a', order: 'oldest' })}`,
  },
  { name: 'the covered repositories', hook: () => useCoveredRepositories(), path: '/api/v1/repositories' },
  { name: 'the summary', hook: () => useSummary(['a']), path: '/api/v1/summary?repository=a' },
  { name: 'dispatch', hook: () => useDispatch(), path: '/api/v1/dispatch' },
])('$name is read from its route', async ({ hook, path }) => {
  const fetch = fetchOf()
  const { result } = render(hook, daemon(), fetch)

  await waitFor(() => expect(result.current.isSuccess).toBe(true))

  expect(requests(fetch).map((request) => request.url)).toEqual([`${address}${path}`])
})

test('another order shows the answer held until its own arrives, and another choice of repositories none', async () => {
  let held = false
  const fetch = vi.fn(async (_request: string | URL | Request, _init?: RequestInit) =>
    held ? new Promise<Response>(() => {}) : json({ items: [] }),
  )
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiProvider host={daemon()} fetch={fetch}>
      {children}
    </ApiProvider>
  )
  const { result, rerender } = renderHook(
    ({ repositories, order }: { repositories: string[]; order: InboxOrder }) => useInbox(repositories, true, order),
    { wrapper, initialProps: { repositories: ['a'], order: 'most_blocking' } },
  )
  await waitFor(() => expect(result.current.isSuccess).toBe(true))
  held = true

  rerender({ repositories: ['a'], order: 'oldest' })
  expect(result.current.data).toEqual({ items: [] })

  rerender({ repositories: ['b'], order: 'oldest' })
  expect(result.current.data).toBeUndefined()
})

test('the Executions of a status in the chosen repositories are read to the last page', async () => {
  const pages = [{ executions: [{ id: 'one' }], nextCursor: 'next' }, { executions: [{ id: 'two' }] }]
  const fetch = fetchOf(() => json(pages.shift()))
  const { result } = render(() => useExecutions('queued', ['a']), daemon(), fetch)

  await waitFor(() => expect(result.current.data).toEqual([{ id: 'one' }, { id: 'two' }]))

  expect(requests(fetch).map((request) => request.url)).toEqual([
    `${address}/api/v1/executions?repository=a&status=queued`,
    `${address}/api/v1/executions?repository=a&status=queued&cursor=next`,
  ])
})

test('a failed later read keeps the data', async () => {
  let status = 200
  const fetch = fetchOf(() => json({ status: 'connected' }, status))
  const { result } = render(useGitHubConnection, daemon(), fetch)
  await waitFor(() => expect(result.current.isSuccess).toBe(true))

  status = 500
  await act(() => result.current.refetch())

  await waitFor(() => expect(result.current.isRefetchError).toBe(true))
  expect(result.current.data).toEqual({ status: 'connected' })
})

test('the focus of the window reads again', async () => {
  const fetch = fetchOf()
  const { result } = render(useGitHubConnection, daemon(), fetch)
  await waitFor(() => expect(result.current.isSuccess).toBe(true))

  act(() => void window.dispatchEvent(new Event('focus')))

  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
})

test.each(['focus', 'visibilitychange'])('after one screen gives way to another, %s is heard once', (event) => {
  const heard = vi.fn()
  focusManager.subscribe(() => {})()
  const leave = focusManager.subscribe(heard)

  window.dispatchEvent(new Event(event))

  expect(heard).toHaveBeenCalledTimes(1)
  leave()
})

test('an answer is read again after 30 seconds', async () => {
  vi.useFakeTimers()
  const fetch = fetchOf()
  render(useGitHubConnection, daemon(), fetch)
  await act(() => vi.advanceTimersByTimeAsync(29_000))
  expect(fetch).toHaveBeenCalledTimes(1)

  await act(() => vi.advanceTimersByTimeAsync(2_000))

  expect(fetch).toHaveBeenCalledTimes(2)
})

test('an action, a failed one too, reads again', async () => {
  const fetch = fetchOf()
  const action = () => Promise.reject(new Error('Refused.'))
  const { result } = render(
    () => ({ connection: useGitHubConnection(), action: useMutation({ mutationFn: action }) }),
    daemon(),
    fetch,
  )
  await waitFor(() => expect(result.current.connection.isSuccess).toBe(true))

  act(() => result.current.action.mutate())

  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
})

test.each([
  { name: 'quiet hours', hook: () => ({ read: useNotificationSettings(), action: useSetQuietHours() }), variables: null },
  {
    name: 'a covered repository',
    hook: () => ({ read: useCoveredRepositories(), action: useCoverRepository() }),
    variables: { repository: 'o/a', runsQueuedWork: true },
  },
  {
    name: 'an uncovered repository',
    hook: () => ({ read: useCoveredRepositories(), action: useUncoverRepository() }),
    variables: 'o/a',
  },
  {
    name: 'the GitHub connection, ended,',
    hook: () => ({ read: useGitHubConnection(), action: useEndGitHubConnection() }),
    variables: undefined,
  },
])('a change of $name is done only once it is read again', async ({ hook, variables }) => {
  const again = Promise.withResolvers<Response>()
  const answer = () => new Response('{}', { headers: { 'content-type': 'application/json' } })
  let reads = 0
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    if (new Request(input, init).method !== 'GET') return answer()
    reads += 1
    return reads === 1 ? answer() : again.promise
  })
  const { result } = render(
    hook as () => { read: { isSuccess: boolean }; action: UseMutationResult<void, Error, unknown> },
    daemon(),
    fetch,
  )
  await waitFor(() => expect(result.current.read.isSuccess).toBe(true))

  act(() => result.current.action.mutate(variables))
  await waitFor(() => expect(reads).toBeGreaterThan(1))
  expect(result.current.action.isPending).toBe(true)

  await act(async () => again.resolve(answer()))
  await waitFor(() => expect(result.current.action.isSuccess).toBe(true))
})

test('the real Factory without an address fails and asks nothing', async () => {
  const fetch = fetchOf()
  const { result } = render(useGitHubConnection, browserHost(), fetch)

  await waitFor(() => expect(result.current.error?.message).toBe('The Factory cannot be reached.'))

  expect(fetch).not.toHaveBeenCalled()
})

test('a failure that is no answer of the API tells of no refused account', async () => {
  const onRefused = vi.fn()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiProvider host={browserHost()} onRefused={onRefused}>
      {children}
    </ApiProvider>
  )
  const { result } = renderHook(useGitHubConnection, { wrapper })

  await waitFor(() => expect(result.current.isError).toBe(true))

  expect(onRefused).not.toHaveBeenCalled()
})

test.each([
  { status: 401, code: 'unauthenticated', reads: 1 },
  { status: 403, code: 'forbidden', reads: 1 },
  { status: 403, code: 'account_not_allowed', reads: 1 },
  { status: 403, code: 'repository_not_available', reads: 0 },
  { status: 502, code: 'factory_unreachable', reads: 0 },
])('an answer of $status $code tells of a refused account $reads times', async ({ status, code, reads }) => {
  const onRefused = vi.fn()
  const fetch = fetchOf(
    () => new Response(JSON.stringify({ code }), { status, headers: { 'content-type': 'application/problem+json' } }),
  )
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiProvider host={daemon()} fetch={fetch} onRefused={onRefused}>
      {children}
    </ApiProvider>
  )
  const { result } = renderHook(useGitHubConnection, { wrapper })

  await waitFor(() => expect(result.current.isError).toBe(true))

  expect(onRefused).toHaveBeenCalledTimes(reads)
})

test('what was merged today is read from the local midnight', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 14, 9, 26))
  const fetch = fetchOf()
  const { result } = render(() => useMergedToday(['a']), daemon(), fetch)

  await waitFor(() => expect(result.current.isSuccess).toBe(true))

  const url = new URL(requests(fetch)[0].url)
  expect(url.pathname).toBe('/api/v1/pull-requests')
  expect(url.searchParams.get('repository')).toBe('a')
  expect(url.searchParams.get('state')).toBe('merged')
  expect(url.searchParams.get('since')).toBe(new Date(2026, 11, 14).toISOString())
})
