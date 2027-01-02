import { useMutation, useQuery } from '@tanstack/react-query'
import { ExecutionContext } from '@vipengele/ts-core-common/execution-context'
import type { Host, MockChange } from '../host/index.ts'
import type { components } from './contract.ts'
import { useConnect } from './provider.tsx'

const context = (name: string) => ExecutionContext.root().newUnitOfWork(name)

// What a person is asked to confirm stays as it was read: no interval, focus or finished action reads it
// again, and the next time it is asked for it is read afresh.
const readOnce = { staleTime: 'static', refetchInterval: false, gcTime: 0 } as const

// For an action of a dialog, which closes once it is done and shows nothing that is read again.
const closesAtOnce = { closesAtOnce: true }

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
    mutationFn: async ({ executionId, questionId, option }: { executionId: string; questionId: string; option: number }) => {
      const api = await connect()
      const request = api
        .put('/api/v1/executions/{id}/questions/{questionId}/answer')
        .path({ id: executionId, questionId })
        .body({ option })
      await request.send(context('answer-question'))
    },
  })
}

/** Ends an Execution that has not ended. */
export function useCancelExecution() {
  const connect = useConnect()
  return useMutation({
    meta: closesAtOnce,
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

/** What happened in every covered repository, newest first: the first page, at the server's own size. */
export function useEvents() {
  const connect = useConnect()
  return useQuery({
    queryKey: ['events'],
    queryFn: async ({ signal }) => {
      const api = await connect()
      return (await api.get('/api/v1/events').signal(signal).send(context('events'))).body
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
    mutationFn: async ({ repository, runsQueuedWork }: { repository: string; runsQueuedWork: boolean }) => {
      const api = await connect()
      const request = api.put('/api/v1/repositories/{owner}/{name}').path(pathOf(repository)).body({ runsQueuedWork })
      await request.send(context('cover-repository'))
    },
  })
}

export function useUncoverRepository() {
  const connect = useConnect()
  return useMutation({
    mutationFn: async (repository: string) => {
      const api = await connect()
      const request = api.delete('/api/v1/repositories/{owner}/{name}').path(pathOf(repository))
      await request.send(context('uncover-repository'))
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
    meta: closesAtOnce,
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
    meta: closesAtOnce,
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
    mutationFn: async ({ repository, number, headCommit }: { repository: string; number: number; headCommit: string }) => {
      const api = await connect()
      const request = api
        .post('/api/v1/pull-requests/{owner}/{name}/{number}/fixes')
        .path({ ...pathOf(repository), number })
        .body({ headCommit })
      await request.send(context('send-for-fixes'))
    },
  })
}

/** Pauses dispatch as a whole, or resumes it. The pauses of the harnesses stay as they are. */
export function useSetDispatchPause() {
  const connect = useConnect()
  return useMutation({
    mutationFn: async (paused: boolean) => {
      const api = await connect()
      if (paused) await api.put('/api/v1/dispatch/pause').send(context('pause-dispatch'))
      else await api.delete('/api/v1/dispatch/pause').send(context('resume-dispatch'))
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
    mutationFn: async () => {
      const api = await connect()
      await api.delete('/api/v1/github/connection').send(context('end-github-connection'))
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
    mutationFn: async ({ kind, enabled }: { kind: string; enabled: boolean }) => {
      const api = await connect()
      const request = api.put('/api/v1/notifications/kinds/{kind}').path({ kind }).body({ enabled })
      await request.send(context('set-notification-kind'))
    },
  })
}

/** Sets the quiet hours, or with `null` has none. One change at a time, so they arrive in the order made. */
export function useSetQuietHours() {
  const connect = useConnect()
  return useMutation({
    scope: { id: 'quiet-hours' },
    mutationFn: async (hours: components['schemas']['QuietHours'] | null) => {
      const api = await connect()
      if (hours) await api.put('/api/v1/notifications/quiet-hours').body(hours).send(context('set-quiet-hours'))
      else await api.delete('/api/v1/notifications/quiet-hours').send(context('clear-quiet-hours'))
    },
  })
}

/** Changes the mock daemon's data. The route is the daemon's own, so the host calls it. */
export function useChangeMockInbox(host: Host) {
  return useMutation({ mutationFn: (change: MockChange) => host.changeMockInbox(change) })
}
