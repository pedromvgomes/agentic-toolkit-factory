import './repositories.css'
import { Button, Link, Table, Typography } from '@vipengele/react-ui'
import { CircleCheck, CircleDashed } from 'lucide-react'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link as RouterLink } from 'react-router'
import type { components } from '../../api/contract.ts'
import { useCoveredRepositories, useGitHubConnection } from '../../api/queries.ts'
import { ReadRefusal } from '../../api/refusal.tsx'
import { shownName } from '../../window/choice.ts'
import { Page } from '../page.tsx'
import type { ScreenProps } from '../screen.ts'
import { AddRepository } from './add-repository.tsx'
import { ChangeRepository } from './change-repository.tsx'

type Repository = components['schemas']['Repository']

/** Every covered repository, whatever the choice in the sidebar. */
export function Repositories({ host }: ScreenProps) {
  const [dialog, setDialog] = useState<'add' | Repository>()
  const root = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const covered = useCoveredRepositories()
  const rows = covered.data?.repositories.filter((row) => row.covered)
  const names = rows?.map((row) => row.repository) ?? []

  function open(next: 'add' | Repository, button: HTMLButtonElement) {
    opener.current = button
    setDialog(next)
  }

  function close() {
    // The page takes the focus only once the dialog is gone. A removed repository took its button along,
    // and the first button is the one that adds.
    flushSync(() => setDialog(undefined))
    const target = opener.current?.isConnected ? opener.current : root.current?.querySelector('button')
    target?.focus()
  }

  return (
    <div className="repositories" ref={root}>
      <Page title="Repositories" subtitle="What the control room covers, and what the Factory may start by itself">
        <Button
          variant="secondary"
          className="repositories-add"
          onClick={(event) => open('add', event.currentTarget)}
        >
          Add a repository…
        </Button>
        {rows ? (
          <>
            <Typography variant="body-lg" as="h2" weight="bold" className="repositories-heading">
              Covered <span className="count">{rows.length}</span>
            </Typography>
            <CoveredTable rows={rows} names={names} onChange={open} />
          </>
        ) : (
          <div className="page-body">
            {covered.error ? (
              <>
                <Typography variant="body-sm" role="alert">
                  <ReadRefusal error={covered.error} />
                </Typography>
                <Button variant="secondary" onClick={() => covered.refetch()}>
                  Try again
                </Button>
              </>
            ) : (
              <Typography variant="body-sm">Reading…</Typography>
            )}
          </div>
        )}
        <div className="page-body">
          <Typography variant="body-sm" color="secondary">
            With lists only, a repository’s Features, pull requests and findings appear here, and nothing starts without
            you. This screen always lists every repository, whatever the app is narrowed to.
          </Typography>
          <Typography variant="body-sm" color="secondary">
            <Connection />
            <Link as={RouterLink} to="/settings">
              Change the connection in Settings
            </Link>
          </Typography>
        </div>
      </Page>
      {dialog === 'add' && <AddRepository host={host} covered={names} onClose={close} />}
      {dialog && dialog !== 'add' && (
        <ChangeRepository row={dialog} name={shownName(dialog.repository, names)} onClose={close} />
      )}
    </div>
  )
}

function Connection() {
  const { data } = useGitHubConnection()
  if (data?.status === 'expired') return 'The GitHub connection has expired. '
  if (data?.status === 'not_connected') return 'GitHub is not connected. '
  return data?.account && `Acting on GitHub as ${data.account.login}. `
}

interface CoveredTableProps {
  rows: Repository[]
  names: string[]
  onChange: (row: Repository, button: HTMLButtonElement) => void
}

function CoveredTable({ rows, names, onChange }: CoveredTableProps) {
  return (
    <Table aria-label="Covered repositories" className="repositories-table">
      <Table.Head>
        <Table.Row>
          <Table.HeaderCell>Repository</Table.HeaderCell>
          <Table.HeaderCell>Runs queued work</Table.HeaderCell>
          <Table.HeaderCell>Starts</Table.HeaderCell>
          <Table.HeaderCell>Its token may write</Table.HeaderCell>
          <Table.Cell />
        </Table.Row>
      </Table.Head>
      <Table.Body>
        {rows.map((row) => {
          const name = shownName(row.repository, names)
          return (
            <Table.Row key={row.repository}>
              <Table.HeaderCell scope="row">
                <span className="repositories-name">{name}</span>
                <span className="repositories-branch">Default branch {row.defaultBranch}</span>
              </Table.HeaderCell>
              <Table.Cell>
                {row.runsQueuedWork ? (
                  <span className="repositories-runs repositories-runs-yes">
                    <CircleCheck size={16} aria-hidden="true" />
                    Yes
                  </span>
                ) : (
                  <span className="repositories-runs">
                    <CircleDashed size={16} aria-hidden="true" />
                    No, lists only
                  </span>
                )}
              </Table.Cell>
              <Table.Cell>{row.starts.map(actionName).join(', ') || 'Nothing'}</Table.Cell>
              <Table.Cell>{permissionsInWords(row.tokenWrites) || 'No token'}</Table.Cell>
              <Table.Cell align="end">
                <Button
                  variant="secondary"
                  aria-label={`Change ${name}…`}
                  onClick={(event) => onChange(row, event.currentTarget)}
                >
                  Change…
                </Button>
              </Table.Cell>
            </Table.Row>
          )
        })}
      </Table.Body>
    </Table>
  )
}

const actionName = (action: string) => (action === 'implement' ? 'implement-backlog-item' : action)

/** GitHub's names of permissions as words, the first with a capital. */
function permissionsInWords(permissions: string[]) {
  const words = permissions.join(', ').replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}
