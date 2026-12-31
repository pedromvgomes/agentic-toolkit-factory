import './app.css'
import { Button, Typography } from '@vipengele/react-ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { HashRouter } from 'react-router'
import { ApiProvider } from './api/provider.tsx'
import type { Host, HostState, StartError } from './host/index.ts'
import { SignIn } from './screens/sign-in/sign-in.tsx'
import { Theme } from './theme/index.ts'
import { AppWindow } from './window/app-window.tsx'
import { useHostCall } from './window/use-host-call.ts'

export function App({ host }: { host: Host }) {
  const [state, setState] = useState<HostState>()
  const [failure, setFailure] = useState<StartError>()
  const [retryFailure, attempt] = useHostCall()
  const reads = useRef(0)
  const readState = useCallback(() => {
    reads.current += 1
    const read = reads.current
    // Answers can arrive out of order, and only the newest read is sure to have the latest state.
    const ifNewest =
      <T,>(use: (answer: T) => void) =>
      (answer: T) => {
        if (read === reads.current) use(answer)
      }
    host.readState().then(
      ifNewest((answer) => {
        setState(answer)
        setFailure(undefined)
      }),
      ifNewest(setFailure),
    )
  }, [host])
  useEffect(readState, [readState])

  // A failed read after the start keeps the running app, on the last state that was read.
  if (failure && !state) {
    return (
      <Theme>
        <div className="start-failure" data-tauri-drag-region>
          <Typography role="alert">The app could not start: {failure.message}</Typography>
          {/* A daemon that keeps ending stops the app here. Off mock data, setting the mode that is on tries it
              again. */}
          <Button variant="secondary" onClick={() => attempt(() => host.setMockData(false))}>
            {failure.mockData ? 'Turn mock data off' : 'Try again'}
          </Button>
          {/* Rendered only with a reason, so that the screen has one alert until a call fails. */}
          {retryFailure && <Typography role="alert">{retryFailure}</Typography>}
        </div>
      </Theme>
    )
  }
  // Nothing is drawn before the appearance is known, so that no other one shows first.
  if (!state) return null

  return (
    <Theme appearance={state.appearance}>
      {state.mockData || state.signedIn ? (
        <ApiProvider host={host} onRefused={readState}>
          <HashRouter>
            <AppWindow host={host} state={state} onStateChange={readState} />
          </HashRouter>
        </ApiProvider>
      ) : (
        <SignIn host={host} problem={state.signInProblem} onSignedIn={readState} />
      )}
    </Theme>
  )
}
