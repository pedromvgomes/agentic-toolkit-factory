import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@vipengele/react-ui'
import { RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useGitHubConnection, type useInbox } from '../api/queries.ts'
import { lastRead } from './last-read.ts'

interface SidebarFootProps {
  mockData: boolean
  inbox: ReturnType<typeof useInbox>
  coveredFailed: boolean
}

/** When GitHub was last read, which a press reads again, and as whom the app acts there. */
export function SidebarFoot({ mockData, inbox, coveredFailed }: SidebarFootProps) {
  const queryClient = useQueryClient()
  const connection = useGitHubConnection()

  const account = accountLine(mockData, connection.data)
  return (
    <div className="sidebar-foot">
      <Button
        variant="ghost"
        className="sidebar-read"
        title="Read everything again"
        onClick={() => queryClient.invalidateQueries()}
      >
        <RefreshCw size={14} aria-hidden="true" />
        {lastRead(inbox, coveredFailed, connection.isError)}
      </Button>
      {account && <p>{account}</p>}
    </div>
  )
}

function accountLine(mockData: boolean, connection: ReturnType<typeof useGitHubConnection>['data']): ReactNode {
  const settings = <Link to="/settings">Open Settings</Link>
  if (connection?.status === 'expired') return <>The GitHub connection has expired. {settings}</>
  if (connection?.status === 'not_connected') return <>GitHub is not connected. {settings}</>
  if (mockData) return 'GitHub, Claude and the Factory are not used'
  return connection?.account && `Acting on GitHub as ${connection.account.login}`
}
