import { Button, Progress, Typography } from '@vipengele/react-ui'
import { useEffect, useState } from 'react'
import type { Host, UpdateState } from '../../host/index.ts'

/** How often the shell is asked, which finds what a check in the background or the menu bar started. */
const askEvery = 1000

/** The newer version of the app, if there is one, and the buttons that look for one and install it. */
export function Updates({ host, attempt }: { host: Host; attempt: (call: () => Promise<void>) => Promise<boolean> }) {
  const [update, setUpdate] = useState<UpdateState>({ state: 'none' })
  const [checking, setChecking] = useState(false)
  // Whether the last "Check now" answered, so that finding nothing is said too.
  const [checked, setChecked] = useState(false)

  useEffect(() => {
    const ask = () => host.updateState().then(setUpdate)
    ask()
    const timer = setInterval(ask, askEvery)
    return () => clearInterval(timer)
  }, [host])

  const installing = update.state === 'installing'

  async function check() {
    setChecking(true)
    setChecked(false)
    const answered = await attempt(async () => setUpdate(await host.checkForUpdate()))
    setChecked(answered)
    setChecking(false)
  }

  async function install() {
    await attempt(async () => {
      await host.installUpdate()
      setUpdate(await host.updateState())
    })
  }

  return (
    <>
      <div className="settings-row">
        {/* Present before it has text, because a screen reader announces a change to it. */}
        <Typography variant="body-sm" role="status" className="settings-update-status">
          {checking ? 'Looking for a newer version…' : statusOf(update, checked)}
        </Typography>
        <div className="settings-update-actions">
          {/* `aria-disabled` and not `disabled`, so that the focus stays on a button that was pressed. */}
          {update.state !== 'none' && (
            <Button aria-disabled={installing} onClick={install}>
              Install update {update.version}
            </Button>
          )}
          <Button variant="secondary" aria-disabled={installing || checking} onClick={check}>
            Check now
          </Button>
        </div>
      </div>
      {update.state === 'installing' && (
        <div className="settings-update-progress">
          <Progress aria-label={`Installing update ${update.version}`} value={update.percent ?? undefined} />
          {update.percent !== null && <Typography variant="body-sm">{update.percent}%</Typography>}
        </div>
      )}
    </>
  )
}

function statusOf(update: UpdateState, checked: boolean) {
  switch (update.state) {
    case 'none':
      return checked ? 'No newer version was found.' : ''
    case 'available':
      return `Version ${update.version} is available.`
    case 'installing':
      return `Installing version ${update.version}. The app starts again when it is done.`
    case 'failed':
      return `The update to version ${update.version} failed: ${update.reason}`
  }
}
