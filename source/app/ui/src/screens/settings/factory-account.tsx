import { Button, Typography } from '@vipengele/react-ui'
import { useEffect } from 'react'
import type { Host } from '../../host/index.ts'
import { useHostCall } from '../../window/use-host-call.ts'

/** The Google account the app is signed in as, which is signed out here. */
export function FactoryAccount({
  host,
  email,
  problem,
  onStateChange,
}: {
  host: Host
  email?: string
  problem?: string
  onStateChange: () => void
}) {
  const [failure, attempt] = useHostCall()

  // The daemon learns the address at its first token renewal, which can follow any one read of the state, so the
  // state is asked for every second until the address is known.
  useEffect(() => {
    if (email) return
    onStateChange()
    const asking = setInterval(onStateChange, 1000)
    return () => clearInterval(asking)
  }, [email, onStateChange])

  async function signOut() {
    if (await attempt(() => host.signOut())) onStateChange()
  }

  return (
    <div className="settings-row">
      <div className="settings-account">
        <span className="settings-name">Factory</span>
        <Typography variant="body-sm" color="secondary" className="settings-hint">
          {email ? `Signed in with Google as ${email}` : 'Signed in with Google'}
        </Typography>
        {/* Present before it has text, because a screen reader announces a change to it. */}
        <Typography variant="body-sm" role="alert" className="settings-hint">
          {failure || problem}
        </Typography>
      </div>
      <div className="settings-actions">
        <Button variant="secondary" onClick={signOut}>
          Sign out
        </Button>
      </div>
    </div>
  )
}
