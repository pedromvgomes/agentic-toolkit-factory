import './sign-in.css'
import { Button, Typography } from '@vipengele/react-ui'
import { useState } from 'react'
import icon from '../../../../../brand/svg/app-icon.svg'
import type { Host } from '../../host/index.ts'
import { orangeButtonClass } from '../../theme/index.ts'

export function SignIn({ host, onSignedIn }: { host: Host; onSignedIn: () => void }) {
  const [failure, setFailure] = useState('')

  async function signIn() {
    // Emptied first, so that the same reason is announced again.
    setFailure('')
    try {
      await host.signIn()
    } catch (error) {
      setFailure((error as Error).message)
      return
    }
    onSignedIn()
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
          <Button variant="secondary" size="lg" onClick={() => host.setMockData(true)}>
            Try it with mock data
          </Button>
        </div>
        <Typography variant="body-sm" color="secondary" className="sign-in-hint">
          Mock data needs no account.
        </Typography>
        {/* Present before it has text, because a screen reader announces a change to it. */}
        <Typography variant="body-sm" role="alert" className="sign-in-failure">
          {failure}
        </Typography>
      </main>
    </div>
  )
}
