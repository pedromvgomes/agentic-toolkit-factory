import './panel.css'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Tabs, ToastRegion, Typography } from '@vipengele/react-ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiProvider } from '../api/provider.tsx'
import {
  useCoveredRepositories,
  useDispatch,
  useEvents,
  useExecutions,
  useGitHubConnection,
  useInbox,
} from '../api/queries.ts'
import type { Host, HostState } from '../host/index.ts'
import { Theme } from '../theme/index.ts'
import { lastRead } from '../window/last-read.ts'
import { useHostCall } from '../window/use-host-call.ts'
import { Activity } from './activity.tsx'
import { NeedsYou } from './needs-you.tsx'
import { Production, Slots } from './production.tsx'

/** The event the shell dispatches on the panel's `window` each time it shows the panel. */
export const shownEvent = 'factory:panel-shown'
/** The event the shell dispatches on the panel's `window` each time it closes the panel. */
export const hiddenEvent = 'factory:panel-hidden'

declare global {
  interface Window {
    /** Set by the shell before `shownEvent` and cleared before `hiddenEvent`: the page can mount after either. */
    factoryPanelShown?: boolean
  }
}

/** Calls `listener` each time the shell dispatches `event` on the panel's `window`. */
function useShellEvent(event: string, listener: () => void) {
  useEffect(() => {
    window.addEventListener(event, listener)
    return () => window.removeEventListener(event, listener)
  }, [event, listener])
}

/**
 * What the menu bar's panel shows. `inShell` says that the app's shell opens and closes it: the shell loads
 * the page while the panel is closed. In a browser the page is always open.
 */
export function Panel({ host, inShell }: { host: Host; inShell: boolean }) {
  const [state, setState] = useState<HostState>()
  const [failure, setFailure] = useState('')
  const reads = useRef(0)
  const readState = useCallback(() => {
    // The shell loads the page while the panel is closed, and a closed panel holds nothing.
    if (inShell && !window.factoryPanelShown) return
    reads.current += 1
    const read = reads.current
    // Answers can arrive out of order, and only the newest read is sure to have the latest state.
    host.readState().then(
      (answer) => {
        if (read !== reads.current) return
        setState(answer)
        setFailure('')
      },
      (error: Error) => {
        if (read === reads.current) setFailure(error.message)
      },
    )
  }, [host, inShell])
  useEffect(readState, [readState])
  useShellEvent(shownEvent, readState)
  // A closed panel holds nothing: what it held may not be this person's to see when it opens again.
  useShellEvent(
    hiddenEvent,
    useCallback(() => {
      reads.current += 1
      setState(undefined)
      setFailure('')
    }, []),
  )

  useEffect(() => {
    const hide = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void host.hidePanel()
    }
    window.addEventListener('keydown', hide)
    return () => window.removeEventListener('keydown', hide)
  }, [host])

  // Nothing is drawn before the appearance is known, so that no other one shows first.
  if (!state && !failure) return null

  let content = <Unavailable host={host} reason={failure} />
  if (state && !failure) {
    content =
      state.mockData || state.signedIn ? (
        // A store per mode, so that no answer of one shows in the other.
        <ApiProvider key={String(state.mockData)} host={host} onRefused={readState}>
          <Content host={host} mockData={state.mockData} />
        </ApiProvider>
      ) : (
        <Unavailable host={host} reason="You are not signed in." />
      )
  }

  return (
    <Theme appearance={state?.appearance}>
      <div className="panel">{content}</div>
      <ToastRegion />
    </Theme>
  )
}

/** Opens the app's window, on the screen at a route when one is given. */
function useOpenWindow(host: Host) {
  const [failure, attempt] = useHostCall()
  const open = useCallback((route?: string) => void attempt(() => host.openScreen(route)), [host, attempt])
  // Present before it has text, because a screen reader announces a change to it.
  const alert = (
    <Typography variant="body-sm" role="alert" className="panel-failure">
      {failure}
    </Typography>
  )
  return [open, alert] as const
}

function Unavailable({ host, reason }: { host: Host; reason: string }) {
  const [open, alert] = useOpenWindow(host)
  return (
    <main className="panel-unavailable">
      <Typography as="h1" variant="h4" weight="bold">
        Factory
      </Typography>
      <Typography role="status">{reason}</Typography>
      <Button variant="secondary" onClick={() => open()}>
        Open Factory
      </Button>
      {alert}
    </main>
  )
}

function Content({ host, mockData }: { host: Host; mockData: boolean }) {
  const queryClient = useQueryClient()
  useShellEvent(shownEvent, useCallback(() => void queryClient.invalidateQueries(), [queryClient]))
  const [open, alert] = useOpenWindow(host)
  // Every repository, whatever the window is narrowed to.
  const inbox = useInbox()
  const running = useExecutions('running')
  const queued = useExecutions('queued')
  const dispatch = useDispatch()
  const events = useEvents()
  const covered = useCoveredRepositories()
  const connection = useGitHubConnection()

  if (inbox.isError && !inbox.data) return <Unavailable host={host} reason="The Factory cannot be reached." />

  const items = inbox.data?.items
  const repositories = covered.data?.repositories.filter((row) => row.covered).length
  const count = items?.length
  const productionFailed = dispatch.isError || running.isError || queued.isError

  return (
    <>
      <header className="panel-head">
        <div>
          <Typography as="h1" variant="h4" weight="bold" className="panel-title">
            {count === undefined
              ? 'Reading…'
              : count === 0
                ? 'Nothing needs you'
                : `${count} ${count === 1 ? 'thing needs' : 'things need'} you`}
          </Typography>
          {repositories !== undefined && (
            <p className="panel-quiet">
              {repositories === 1 ? 'In 1 repository' : `In all ${repositories} repositories`}
            </p>
          )}
        </div>
        <div className="panel-head-actions">
          {mockData && <span className="panel-mock">Mock data</span>}
          <Button variant="secondary" onClick={() => open()}>
            Open Factory
          </Button>
        </div>
      </header>
      {alert}
      <Slots dispatch={dispatch.data} running={running.data} queued={queued.data} />
      <Tabs className="panel-tabs">
        <Tabs.List aria-label="Show">
          <Tabs.Tab value="needs-you">Needs you{count ? ` ${count}` : ''}</Tabs.Tab>
          <Tabs.Tab value="production">Production</Tabs.Tab>
          <Tabs.Tab value="activity">Activity</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="needs-you" className="panel-body">
          <NeedsYou host={host} items={items} onOpen={open} />
        </Tabs.Panel>
        <Tabs.Panel value="production" className="panel-body">
          <Production
            dispatch={dispatch.data}
            running={running.data}
            queued={queued.data}
            failed={productionFailed}
            onSettings={() => open('/settings')}
          />
        </Tabs.Panel>
        <Tabs.Panel value="activity" className="panel-body">
          <Activity host={host} events={events.data?.events} failed={events.isError} />
        </Tabs.Panel>
      </Tabs>
      <footer className="panel-foot">
        <span>{lastRead(inbox, covered.isError, connection.isError || productionFailed)}</span>
        <Button variant="secondary" onClick={() => open('/settings')}>
          Settings
        </Button>
      </footer>
    </>
  )
}
