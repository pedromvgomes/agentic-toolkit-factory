import { useQuery } from '@tanstack/react-query'
import { ExecutionContext } from '@vipengele/ts-core-common/execution-context'
import { useConnect } from './provider.tsx'

const context = (name: string) => ExecutionContext.root().newUnitOfWork(name)

/** The inbox of these repositories, or of every covered one. Nothing is read while it is not `enabled`. */
export function useInbox(repositories?: string[], enabled = true) {
  const connect = useConnect()
  return useQuery({
    queryKey: ['inbox', repositories ?? null],
    enabled,
    // Dropped once no screen shows it, so that a choice made again does not show its counts of back then.
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const api = await connect()
      const request = api.get('/api/v1/inbox').query({ repository: repositories }).signal(signal)
      return (await request.send(context('inbox'))).body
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
