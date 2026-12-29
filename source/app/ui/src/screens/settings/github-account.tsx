import { Button, ConfirmDialog, Typography } from '@vipengele/react-ui'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { components } from '../../api/contract.ts'
import { useEndGitHubConnection, useGitHubConnection, useStartGitHubConnection } from '../../api/queries.ts'
import { ActionRefusal, ReadRefusal } from '../../api/refusal.tsx'
import type { Host } from '../../host/index.ts'
import { useHostCall } from '../../window/use-host-call.ts'
import { useOpenGitHub } from '../../window/use-open-github.ts'

type Connection = components['schemas']['Connection']

const connectLabels = { connected: 'Reconnect…', expired: 'Renew…', not_connected: 'Connect…' }

/** The GitHub connection, which is connected, renewed and ended here. */
export function GitHubAccount({ host }: { host: Host }) {
  const connection = useGitHubConnection()
  const start = useStartGitHubConnection()
  const end = useEndGitHubConnection()
  const openGitHub = useOpenGitHub(host)
  const [openFailure, attempt] = useHostCall()
  const [inBrowser, setInBrowser] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const actions = useRef<HTMLDivElement>(null)
  const question = useRef<HTMLDialogElement>(null)
  const status = connection.data?.status

  // The library disables the button that confirms while it waits, which takes the focus out of the question.
  useEffect(() => {
    if (end.isError) question.current?.querySelector('button')?.focus()
  }, [end.isError])

  async function open(address: string) {
    // Said before the address is opened, because the maintainer may be back at once.
    setInBrowser(true)
    const back = () => {
      setInBrowser(false)
      void connection.refetch()
    }
    if (!(await attempt(() => openGitHub(address, back)))) setInBrowser(false)
  }

  function askToDisconnect() {
    end.reset()
    setConfirming(true)
  }

  async function disconnect() {
    await end.mutateAsync()
    // The button that asked goes with the connection, so the one that connects takes the focus.
    flushSync(() => setConfirming(false))
    actions.current?.querySelector('button')?.focus()
  }

  return (
    <div className="settings-row">
      <div className="settings-account">
        <span className="settings-name">GitHub</span>
        <Typography variant="body-sm" color="secondary" className="settings-hint">
          {connection.data ? <State connection={connection.data} /> : !connection.error && 'Reading…'}
        </Typography>
        {/* Both are present before they have text, because a screen reader announces a change to them. */}
        <Typography variant="body-sm" role="status" className="settings-hint">
          {inBrowser && 'Finish in the browser.'}
        </Typography>
        <Typography variant="body-sm" role="alert" className="settings-hint">
          {!connection.data && connection.error && <ReadRefusal error={connection.error} />}
          {start.error && <ActionRefusal error={start.error} />}
          {openFailure}
        </Typography>
      </div>
      <div className="settings-actions" ref={actions}>
        {status ? (
          <Button
            variant="secondary"
            aria-disabled={start.isPending}
            onClick={() =>
              start.isPending || start.mutate(undefined, { onSuccess: ({ authorizeUrl }) => open(authorizeUrl) })
            }
          >
            {connectLabels[status]}
          </Button>
        ) : (
          connection.error && (
            <Button variant="secondary" onClick={() => connection.refetch()}>
              Try again
            </Button>
          )
        )}
        {status && status !== 'not_connected' && (
          <Button variant="secondary" onClick={askToDisconnect}>
            Disconnect…
          </Button>
        )}
      </div>
      <ConfirmDialog
        ref={question}
        tone="danger"
        title="Disconnect GitHub?"
        description={
          <>
            Queuing, answering, approving and merging stop at once, until you connect again.
            <span role="alert" className="settings-refusal">
              {end.error && <ActionRefusal error={end.error} />}
            </span>
          </>
        }
        confirmLabel="Disconnect"
        open={confirming}
        onOpenChange={setConfirming}
        onConfirm={disconnect}
      />
    </div>
  )
}

function State({ connection: { status, account, unavailable } }: { connection: Connection }) {
  if (status === 'connected') {
    return <>Acting as {account?.login}. The connection is kept on the server, never on this Mac.</>
  }
  return (
    <>
      {status === 'expired' ? <>The connection as {account?.login} has expired.</> : 'Not connected.'}
      {unavailable.length > 0 && ` Not working: ${unavailable.join(', ')}.`}
    </>
  )
}
