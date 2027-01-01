import { focusManager, useMutation, type UseMutationResult } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { browserHost, type Host } from '../host/index.ts'
import { ApiProvider } from './provider.tsx'
import {
  type InboxOrder,
  useAnswerQuestion,
  useCoverRepository,
  useCoveredRepositories,
  useDispatch,
  useEndGitHubConnection,
  useExecution,
  useExecutions,
  useGitHubConnection,
  useInbox,
  useMergedToday,
  useNotificationSettings,
  useSendForFixes,
  useSetDispatchPause,
  useSetNotificationKind,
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

const hours = { from: '22:00', to: '08:00', timeZone: 'Europe/Lisbon' }
const row = (name: string, runsQueuedWork: boolean) => ({ repository: `o/${name}`, covered: true, runsQueuedWork })
const settings = (enabled: boolean, quietHours?: object) => ({ kinds: [{ kind: 'pull_requests', enabled }], quietHours })
const entry = (id: string, more: object) => ({ id, type: 'decision_to_make', ...more })
const settle = (number: number) => entry(`settle-${number}`, { type: 'pr_to_settle', pullRequest: { repository: 'o/a', number } })

/** Each change, what was read before it, its answer, and what is shown once it is done. */
const changes: {
  name: string
  hook: () => { read: { isSuccess: boolean; data?: unknown }; action: unknown }
  variables?: unknown
  before: unknown
  answer?: unknown
  after: unknown
}[] = [
  {
    name: 'quiet hours, set,',
    hook: () => ({ read: useNotificationSettings(), action: useSetQuietHours() }),
    variables: hours,
    before: settings(true),
    answer: settings(true, hours),
    after: settings(true, hours),
  },
  {
    name: 'quiet hours, cleared,',
    hook: () => ({ read: useNotificationSettings(), action: useSetQuietHours() }),
    variables: null,
    before: settings(true, hours),
    after: settings(true),
  },
  {
    name: 'a kind of notification',
    hook: () => ({ read: useNotificationSettings(), action: useSetNotificationKind() }),
    variables: { kind: 'pull_requests', enabled: false },
    before: settings(true),
    answer: settings(false),
    after: settings(false),
  },
  {
    name: 'a covered repository',
    hook: () => ({ read: useCoveredRepositories(), action: useCoverRepository() }),
    variables: { repository: 'o/a', runsQueuedWork: true },
    before: { repositories: [row('a', false), row('b', false)] },
    answer: row('a', true),
    after: { repositories: [row('a', true), row('b', false)] },
  },
  {
    name: 'a repository, added,',
    hook: () => ({ read: useCoveredRepositories(), action: useCoverRepository() }),
    variables: { repository: 'o/b', runsQueuedWork: false },
    before: { repositories: [row('a', false)] },
    answer: row('b', false),
    after: { repositories: [row('a', false), row('b', false)] },
  },
  {
    name: 'an uncovered repository',
    hook: () => ({ read: useCoveredRepositories(), action: useUncoverRepository() }),
    variables: 'o/a',
    before: { repositories: [row('a', false), row('b', false)] },
    after: { repositories: [row('b', false)] },
  },
  {
    name: 'the GitHub connection, ended,',
    hook: () => ({ read: useGitHubConnection(), action: useEndGitHubConnection() }),
    before: { status: 'connected' },
    answer: { status: 'not_connected' },
    after: { status: 'not_connected' },
  },
  {
    name: 'dispatch, paused,',
    hook: () => ({ read: useDispatch(), action: useSetDispatchPause() }),
    variables: true,
    before: { harnesses: [] },
    answer: { harnesses: [], pause: { by: 'person' } },
    after: { harnesses: [], pause: { by: 'person' } },
  },
  {
    name: 'an Execution, its question answered,',
    hook: () => ({ read: useExecution('exec-1'), action: useAnswerQuestion() }),
    variables: { executionId: 'exec-1', questionId: 'q-1', option: 0 },
    before: { id: 'exec-1', question: { id: 'q-1' } },
    answer: { id: 'exec-1' },
    after: { id: 'exec-1' },
  },
  {
    name: 'the inbox, a question of it answered,',
    hook: () => ({ read: useInbox(), action: useAnswerQuestion() }),
    variables: { executionId: 'exec-1', questionId: 'q-1', option: 0 },
    before: { items: [entry('1', { executionId: 'exec-1' }), entry('2', { executionId: 'exec-2' }), entry('3', {})] },
    answer: { id: 'exec-1' },
    after: { items: [entry('2', { executionId: 'exec-2' }), entry('3', {})] },
  },
  {
    name: 'the inbox, an answer sent again while a later question is open,',
    hook: () => ({ read: useInbox(), action: useAnswerQuestion() }),
    variables: { executionId: 'exec-1', questionId: 'q-1', option: 0 },
    before: { items: [entry('1', { executionId: 'exec-1' })] },
    answer: { id: 'exec-1', question: { id: 'q-2' } },
    after: { items: [entry('1', { executionId: 'exec-1' })] },
  },
  {
    name: 'the inbox, a pull request of it sent for fixes,',
    hook: () => ({ read: useInbox(), action: useSendForFixes() }),
    variables: { repository: 'o/a', number: 4, headCommit: 'abc' },
    before: {
      items: [settle(4), settle(5), entry('1', { executionId: 'exec-1', pullRequest: { repository: 'o/a', number: 4 } })],
    },
    answer: {},
    after: { items: [settle(5), entry('1', { executionId: 'exec-1', pullRequest: { repository: 'o/a', number: 4 } })] },
  },
]

test.each(changes)(
  'a change of $name is done once it is answered, and is shown while no later read answers',
  async ({ hook, variables, before, answer, after }) => {
    let reads = 0
    const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (new Request(input, init).method !== 'GET') {
        return answer === undefined ? new Response(null, { status: 204 }) : json(answer)
      }
      reads += 1
      return reads === 1 ? json(before) : new Promise<Response>(() => {})
    })
    const { result } = render(
      hook as () => { read: { isSuccess: boolean; data?: unknown }; action: UseMutationResult<void, Error, unknown> },
      daemon(),
      fetch,
    )
    await waitFor(() => expect(result.current.read.data).toEqual(before))

    act(() => result.current.action.mutate(variables))

    await waitFor(() => expect(result.current.action.isSuccess).toBe(true))
    expect(result.current.read.data).toEqual(after)
    expect(reads).toBe(2)
  },
)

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
