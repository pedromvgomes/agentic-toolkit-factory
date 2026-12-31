import './sign-in.css'
import { Button, Typography } from '@vipengele/react-ui'
import { useState } from 'react'
import icon from '../../../../../brand/svg/app-icon.svg'
import type { Host } from '../../host/index.ts'
import { orangeButtonClass } from '../../theme/index.ts'
import { useHostCall } from '../../window/use-host-call.ts'

export function SignIn({
  host,
  signingIn,
  problem,
  onStateChange,
}: {
  host: Host
  signingIn?: boolean
  problem?: string
  /** Resolves once the state has been read again. */
  onStateChange: () => Promise<void>
}) {
  const [failure, attempt] = useHostCall()
  const [starting, setStarting] = useState(false)
  const waiting = starting || signingIn

  async function signIn() {
    setStarting(true)
    // The state is read before the wait ends, so that the reason an earlier sign-in ended does not show between.
    if (await attempt(() => host.signIn())) await onStateChange()
    setStarting(false)
  }

  return (
    <div className="sign-in">
      {/* The Mac draws its window buttons over the start of this bar, which moves the window. */}
      <header className="sign-in-bar" data-tauri-drag-region>Factory</header>
      <main className="sign-in-main">
        <img className="sign-in-icon" src={icon} alt="" />
        <Typography variant="h3" as="h1" weight="bold" className="sign-in-title">
          Agentic Toolkit Factory
        </Typography>
        <Typography color="secondary" className="sign-in-tagline">
          Plan, answer, approve and merge in one place.
        </Typography>
        <div className="sign-in-actions">
          <Button variant="primary" size="lg" className={orangeButtonClass} onClick={signIn}>
            Sign in with Google
          </Button>
          <Button variant="secondary" size="lg" onClick={() => attempt(() => host.setMockData(true))}>
            Try it with mock data
          </Button>
        </div>
        <Typography variant="body-sm" color="secondary" className="sign-in-hint">
          Mock data needs no account.
        </Typography>
        {/* Both are present before they have text, because a screen reader announces a change to them. */}
        <Typography variant="body-sm" role="status" className="sign-in-outcome">
          {waiting && 'Finish in the browser.'}
        </Typography>
        <Typography variant="body-sm" role="alert" className="sign-in-outcome sign-in-failure">
          {!waiting && (failure || problem)}
        </Typography>
      </main>
    </div>
  )
}
