import { useCallback, useEffect, useState } from 'react'
import { HashRouter } from 'react-router'
import type { Host, HostState } from './host/index.ts'
import { SignIn } from './screens/sign-in/sign-in.tsx'
import { Theme } from './theme/index.ts'
import { AppWindow } from './window/app-window.tsx'

export function App({ host }: { host: Host }) {
  const [state, setState] = useState<HostState>()
  const readState = useCallback(() => {
    void host.readState().then(setState)
  }, [host])
  useEffect(readState, [readState])

  // Nothing is drawn before the appearance is known, so that no other one shows first.
  if (!state) return null

  return (
    <Theme appearance={state.appearance}>
      {state.mockData || state.signedIn ? (
        <HashRouter>
          <AppWindow host={host} state={state} onStateChange={readState} />
        </HashRouter>
      ) : (
        <SignIn host={host} onSignedIn={readState} />
      )}
    </Theme>
  )
}
