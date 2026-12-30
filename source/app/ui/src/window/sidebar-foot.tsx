import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@vipengele/react-ui'
import { RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useGitHubConnection, type useInbox } from '../api/queries.ts'

interface SidebarFootProps {
  mockData: boolean
  inbox: ReturnType<typeof useInbox>
  coveredFailed: boolean
}

/** When GitHub was last read, which a press reads again, and as whom the app acts there. */
export function SidebarFoot({ mockData, inbox, coveredFailed }: SidebarFootProps) {
  const queryClient = useQueryClient()
  const connection = useGitHubConnection()

  function lastRead() {
    if (!inbox.data) {
      return inbox.isError || coveredFailed ? 'The Factory cannot be reached. Try again' : 'Reading…'
    }
    const { readAt, reachable } = inbox.data.github
    // The last attempt stands for now: it is seconds old, and each one draws this line again.
    const at = shownTime(new Date(readAt), new Date(Math.max(inbox.dataUpdatedAt, inbox.errorUpdatedAt)))
    if (inbox.isError || coveredFailed || connection.isError) return `Not updated since ${at}`
    return reachable ? `Up to date, ${at}` : `GitHub is not answering, as of ${at}`
  }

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
        {lastRead()}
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

const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })

/** The time in the computer's time zone, with the date when it is not today's. */
function shownTime(time: Date, now: Date) {
  const clock = timeFormat.format(time)
  return time.toDateString() === now.toDateString() ? clock : `${dateFormat.format(time)} ${clock}`
}
