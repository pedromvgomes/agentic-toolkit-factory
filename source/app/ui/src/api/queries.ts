import { type QueryClient, useMutation, useQuery } from '@tanstack/react-query'
import { ExecutionContext } from '@vipengele/ts-core-common/execution-context'
import type { Host, MockChange } from '../host/index.ts'
import type { components } from './contract.ts'
import { useConnect } from './provider.tsx'

const context = (name: string) => ExecutionContext.root().newUnitOfWork(name)

// What a person is asked to confirm stays as it was read: no interval, focus or finished action reads it
// again, and the next time it is asked for it is read afresh.
const readOnce = { staleTime: 'static', refetchInterval: false, gcTime: 0 } as const

// An action is done once it is answered, before anything is read again. So one that changes what its own screen
// goes on showing puts the change into the store from its answer: a failed or slow read then hides nothing of it.

/** Takes what an action has settled out of every inbox in the store. */
function leaveInbox(client: QueryClient, settled: (item: components['schemas']['InboxItem']) => boolean) {
  client.setQueriesData<components['schemas']['Inbox']>(
    { queryKey: ['inbox'] },
    (inbox) => inbox && { ...inbox, items: inbox.items.filter((item) => !settled(item)) },
  )
}

/** Changes the covered repositories in the store, if they were read. */
function changeCovered(
  client: QueryClient,
  change: (rows: components['schemas']['RepositoryRow'][]) => components['schemas']['RepositoryRow'][],
) {
  client.setQueryData<{ repositories: components['schemas']['RepositoryRow'][] }>(
    ['repositories'],
    (covered) => covered && { ...covered, repositories: change(covered.repositories) },
  )
}

export type InboxOrder = 'most_blocking' | 'oldest'

/** The inbox of these repositories, or of every covered one. Nothing is read while it is not `enabled`. */
export function useInbox(repositories?: string[], enabled = true, order: InboxOrder = 'most_blocking') {
  const connect = useConnect()
  return useQuery({
    queryKey: ['inbox', repositories ?? null, order],
    enabled,
    // While another order is read, the same repositories' answer in the order before it stays. An answer of
    // another choice never does, nor one of this same read from earlier.
    placeholderData: (previous: components['schemas']['Inbox'] | undefined, query) =>
      query && query.queryKey[2] !== order && JSON.stringify(query.queryKey[1]) === JSON.stringify(repositories ?? null)
        ? previous
        : undefined,
    // Dropped once no screen shows it, so that a choice made again does not show its counts of back then.
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const api = await connect()
      // The default order is left for the server to apply.
      const query = { repository: repositories, order: order === 'oldest' ? order : undefined }
      const request = api.get('/api/v1/inbox').query(query).signal(signal)
      return (await request.send(context('inbox'))).body
    },
  })
}

/** The totals and the stations of these repositories, or of every covered one. */
export function useSummary(repositories?: string[], enabled = true) {
  const connect = useConnect()
  return useQuery({
    queryKey: ['summary', repositories ?? null],
    enabled,
    // As with the inbox, a choice made again does not show its counts of back then.
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const api = await connect()
      const request = api.get('/api/v1/summary').query({ repository: repositories }).signal(signal)
      return (await request.send(context('summary'))).body
    },
  })
}

/** Every Execution of one status in these repositories, or in every covered one. Every page is read. */
export function useExecutions(
  status: components['schemas']['ExecutionStatus'],
  repositories?: string[],
  enabled = true,
) {
  const connect = useConnect()
  return useQuery({
    queryKey: ['executions', status, repositories ?? null],
    enabled,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const api = await connect()
      const executions: components['schemas']['Execution'][] = []
      let cursor: string | undefined
      do {
        const query = { repository: repositories, status: [status], cursor }
        const { body } = await api.get('/api/v1/executions').query(query).signal(signal).send(context('executions'))
        executions.push(...body.executions)
        cursor = body.nextCursor
      } while (cursor)
      return executions
    },
  })
}

/** One Execution with what it asks. Nothing is read without an id. */
export function useExecution(id?: string) {
  const connect = useConnect()
  return useQuery({
    queryKey: ['execution', id],
    enabled: id !== undefined,
    // A question answered since is not offered again.
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const api = await connect()
      const request = api.get('/api/v1/executions/{id}').path({ id: id as string }).signal(signal)
      return (await request.send(context('execution'))).body
    },
  })
}

/** Answers a choice question with one of its options, by its position. */
export function useAnswerQuestion() {
  const connect = useConnect()
  return useMutation({
    mutationFn: async (
      { executionId, questionId, option }: { executionId: string; questionId: string; option: number },
      { client },
    ) => {
      const api = await connect()
      const request = api
        .put('/api/v1/executions/{id}/questions/{questionId}/answer')
        .path({ id: executionId, questionId })
        .body({ option })
      const { body } = await request.send(context('answer-question'))
      client.setQueryData(['execution', executionId], body)
      // An answer sent again can find a later question open, which still waits.
      if (!body.question) leaveInbox(client, (item) => item.executionId === executionId)
    },
  })
}

/** Ends an Execution that has not ended. */
export function useCancelExecution() {
  const connect = useConnect()
  return useMutation({
    mutationFn: async (id: string) => {
      const api = await connect()
      await api.put('/api/v1/executions/{id}/cancellation').path({ id }).send(context('cancel-execution'))
    },
  })
}

export function useDispatch() {
  const connect = useConnect()
  return useQuery({
    queryKey: ['dispatch'],
    queryFn: async ({ signal }) => {
      const api = await connect()
      return (await api.get('/api/v1/dispatch').signal(signal).send(context('dispatch'))).body
    },
  })
}

/** What was merged since this computer's midnight in these repositories, or in every covered one. */
export function useMergedToday(repositories?: string[], enabled = true) {
  const connect = useConnect()
  return useQuery({
    queryKey: ['pull-requests', 'merged-today', repositories ?? null],
    enabled,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const api = await connect()
      // Taken at each read, so that the day turns over while the screen stays.
      const since = new Date(new Date().setHours(0, 0, 0, 0)).toISOString()
      const query = { repository: repositories, state: ['merged' as const], since }
      const request = api.get('/api/v1/pull-requests').query(query).signal(signal)
      return (await request.send(context('merged-today'))).body
    },
  })
}

export function useCoveredRepositories() {
  const connect = useConnect()
  return useQuery({
    queryKey: ['repositories'],
    queryFn: async ({ signal }) => {
      const api = await connect()
      return (await api.get('/api/v1/repositories').signal(signal).send(context('repositories'))).body
    },
  })
}

/** The repositories the Factory can cover and does not, and the address where it is given access to more. */
export function useUncoveredRepositories() {
  const connect = useConnect()
  return useQuery({
    queryKey: ['repositories', 'uncovered'],
    // Dropped once no screen shows it, so that a repository covered since is not offered again.
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const api = await connect()
      const request = api.get('/api/v1/repositories').query({ covered: false }).signal(signal)
      return (await request.send(context('uncovered-repositories'))).body
    },
  })
}

const pathOf = (repository: string) => {
  const [owner, name] = repository.split('/')
  return { owner, name }
}

/** Covers a repository, or changes whether queued work runs in a covered one. */
export function useCoverRepository() {
  const connect = useConnect()
  return useMutation({
    mutationFn: async ({ repository, runsQueuedWork }: { repository: string; runsQueuedWork: boolean }, { client }) => {
      const api = await connect()
      const request = api.put('/api/v1/repositories/{owner}/{name}').path(pathOf(repository)).body({ runsQueuedWork })
      const { body } = await request.send(context('cover-repository'))
      changeCovered(client, (rows) =>
        rows.some((row) => row.repository === body.repository)
          ? rows.map((row) => (row.repository === body.repository ? body : row))
          : [...rows, body],
      )
    },
  })
}

export function useUncoverRepository() {
  const connect = useConnect()
  return useMutation({
    mutationFn: async (repository: string, { client }) => {
      const api = await connect()
      const request = api.delete('/api/v1/repositories/{owner}/{name}').path(pathOf(repository))
      await request.send(context('uncover-repository'))
      changeCovered(client, (rows) => rows.filter((row) => row.repository !== repository))
    },
  })
}

/** One Backlog issue as it is at the first read, which no later one changes. */
export function useBacklogIssueOnce(repository: string, number: number) {
  const connect = useConnect()
  return useQuery({
    queryKey: ['backlog-issue', 'once', repository, number],
    ...readOnce,
    queryFn: async ({ signal }) => {
      const api = await connect()
      const path = { ...pathOf(repository), number }
      const request = api.get('/api/v1/backlog/{owner}/{name}/{number}').path(path).signal(signal)
      return (await request.send(context('backlog-issue'))).body
    },
  })
}

/** Queues a Backlog item as long as its body is still `bodyHash`, or allows a stopped one more review passes. */
export function useQueueItem() {
  const connect = useConnect()
  return useMutation({
    mutationFn: async ({
      repository,
      number,
      ...body
    }: { repository: string; number: number; bodyHash: string; passes?: number }) => {
      const api = await connect()
      const request = api
        .put('/api/v1/backlog/{owner}/{name}/{number}/queue')
        .path({ ...pathOf(repository), number })
        .body(body)
      await request.send(context('queue-item'))
    },
  })
}

/** One pull request as it is at the first read, which no later one changes. */
export function usePullRequestOnce(repository: string, number: number) {
  const connect = useConnect()
  return useQuery({
    queryKey: ['pull-request', 'once', repository, number],
    ...readOnce,
    queryFn: async ({ signal }) => {
      const api = await connect()
      const path = { ...pathOf(repository), number }
      const request = api.get('/api/v1/pull-requests/{owner}/{name}/{number}').path(path).signal(signal)
      return (await request.send(context('pull-request'))).body
    },
  })
}

/** Merges a pull request as long as its head is still `headCommit`. High risk and a release need `confirmed`. */
export function useMergePullRequest() {
  const connect = useConnect()
  return useMutation({
    mutationFn: async ({
      repository,
      number,
      ...body
    }: { repository: string; number: number; headCommit: string; confirmed?: true }) => {
      const api = await connect()
      const request = api
        .put('/api/v1/pull-requests/{owner}/{name}/{number}/merge')
        .path({ ...pathOf(repository), number })
        .body(body)
      await request.send(context('merge-pull-request'))
    },
  })
}

/** Sends a pull request for fixes of everything open on it, as long as its head is still `headCommit`. */
export function useSendForFixes() {
  const connect = useConnect()
  return useMutation({
    mutationFn: async (
      { repository, number, headCommit }: { repository: string; number: number; headCommit: string },
      { client },
    ) => {
      const api = await connect()
      const request = api
        .post('/api/v1/pull-requests/{owner}/{name}/{number}/fixes')
        .path({ ...pathOf(repository), number })
        .body({ headCommit })
      await request.send(context('send-for-fixes'))
      leaveInbox(
        client,
        ({ type, pullRequest }) =>
          type === 'pr_to_settle' && pullRequest?.repository === repository && pullRequest.number === number,
      )
    },
  })
}

/** Pauses dispatch as a whole, or resumes it. The pauses of the harnesses stay as they are. */
export function useSetDispatchPause() {
  const connect = useConnect()
  return useMutation({
    mutationFn: async (paused: boolean, { client }) => {
      const api = await connect()
      const { body } = paused
        ? await api.put('/api/v1/dispatch/pause').send(context('pause-dispatch'))
        : await api.delete('/api/v1/dispatch/pause').send(context('resume-dispatch'))
      client.setQueryData(['dispatch'], body)
    },
  })
}

export function useGitHubConnection() {
  const connect = useConnect()
  return useQuery({
    queryKey: ['github-connection'],
    queryFn: async ({ signal }) => {
      const api = await connect()
      return (await api.get('/api/v1/github/connection').signal(signal).send(context('github-connection'))).body
    },
  })
}

/** Starts connecting or renewing the connection. Answers the address to open in the browser. */
export function useStartGitHubConnection() {
  const connect = useConnect()
  return useMutation({
    mutationFn: async () => {
      const api = await connect()
      const request = api.post('/api/v1/github/connection/authorizations')
      return (await request.send(context('start-github-connection'))).body
    },
  })
}

export function useEndGitHubConnection() {
  const connect = useConnect()
  return useMutation({
    mutationFn: async (_: void, { client }) => {
      const api = await connect()
      const { body } = await api.delete('/api/v1/github/connection').send(context('end-github-connection'))
      client.setQueryData(['github-connection'], body)
    },
  })
}

export function useNotificationSettings() {
  const connect = useConnect()
  return useQuery({
    queryKey: ['notification-settings'],
    queryFn: async ({ signal }) => {
      const api = await connect()
      const request = api.get('/api/v1/notifications/settings').signal(signal)
      return (await request.send(context('notification-settings'))).body
    },
  })
}

export function useSetNotificationKind() {
  const connect = useConnect()
  return useMutation({
    mutationFn: async ({ kind, enabled }: { kind: string; enabled: boolean }, { client }) => {
      const api = await connect()
      const request = api.put('/api/v1/notifications/kinds/{kind}').path({ kind }).body({ enabled })
      const { body } = await request.send(context('set-notification-kind'))
      client.setQueryData(['notification-settings'], body)
    },
  })
}

/** Sets the quiet hours, or with `null` has none. One change at a time, so they arrive in the order made. */
export function useSetQuietHours() {
  const connect = useConnect()
  return useMutation({
    scope: { id: 'quiet-hours' },
    mutationFn: async (hours: components['schemas']['QuietHours'] | null, { client }) => {
      const api = await connect()
      if (hours) {
        const request = api.put('/api/v1/notifications/quiet-hours').body(hours)
        client.setQueryData(['notification-settings'], (await request.send(context('set-quiet-hours'))).body)
      } else {
        await api.delete('/api/v1/notifications/quiet-hours').send(context('clear-quiet-hours'))
        client.setQueryData<components['schemas']['Settings']>(
          ['notification-settings'],
          (settings) => settings && { ...settings, quietHours: undefined },
        )
      }
    },
  })
}

/** Changes the mock daemon's data. The route is the daemon's own, so the host calls it. */
export function useChangeMockInbox(host: Host) {
  return useMutation({ mutationFn: (change: MockChange) => host.changeMockInbox(change) })
}
