import { QueryClientProvider } from '@tanstack/react-query'
import type { HttpFetch } from '@vipengele/ts-core-http'
import { createContext, type ReactNode, useContext, useState } from 'react'
import type { Host } from '../host/index.ts'
import { type Api, connector } from './client.ts'
import { createQueryClient } from './query-client.ts'

const ConnectContext = createContext<(() => Promise<Api>) | null>(null)

/** What every query and action below reads through. `fetch` is the browser's where none is given. */
export function ApiProvider({
  host,
  fetch,
  onRefused,
  children,
}: {
  host: Host
  fetch?: HttpFetch
  /** Called when an answer refuses the account. */
  onRefused?: () => void
  children: ReactNode
}) {
  const [queryClient] = useState(() => createQueryClient(onRefused))
  return (
    <ConnectContext value={connector(host, fetch)}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ConnectContext>
  )
}

export function useConnect(): () => Promise<Api> {
  const connect = useContext(ConnectContext)
  if (!connect) throw new Error('There is no ApiProvider above this component.')
  return connect
}
