import { Button, TextField, Toggle, Typography } from '@vipengele/react-ui'
import { useId, useState } from 'react'
import type { components } from '../../api/contract.ts'
import { useNotificationSettings, useSetNotificationKind, useSetQuietHours } from '../../api/queries.ts'
import { ActionRefusal, ReadRefusal } from '../../api/refusal.tsx'

type Settings = components['schemas']['Settings']
type QuietHours = components['schemas']['QuietHours']
type Times = Pick<QuietHours, 'from' | 'to'>

const night: Times = { from: '22:00', to: '08:00' }
const timePattern = /^([01][0-9]|2[0-3]):[0-5][0-9]$/

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** The hours in the time zone this computer is in, which quiet hours take when they are turned on. */
const here = ({ from, to }: Times): QuietHours => ({ from, to, timeZone: localZone() })

/** The kinds that notify, and the quiet hours. */
export function Notifications() {
  const settings = useNotificationSettings()
  const setKind = useSetNotificationKind()

  return (
    <>
      {settings.data?.kinds.map(({ kind, label, enabled }) => (
        <Kind
          key={kind}
          label={label}
          enabled={enabled}
          onChange={(on) => setKind.mutate({ kind, enabled: on })}
        />
      ))}
      {settings.data && <Quiet hours={settings.data.quietHours} />}
      {!settings.data && !settings.error && (
        <Typography variant="body-sm" color="secondary" className="settings-hint">
          Reading…
        </Typography>
      )}
      {/* Present before it has text, because a screen reader announces a change to it. */}
      <Typography variant="body-sm" role="alert" className="settings-hint">
        {!settings.data && settings.error && <ReadRefusal error={settings.error} />}
        {setKind.error && <ActionRefusal error={setKind.error} />}
      </Typography>
      {!settings.data && settings.error && (
        <Button variant="secondary" onClick={() => settings.refetch()}>
          Try again
        </Button>
      )}
    </>
  )
}

function Kind({ label, enabled, onChange }: { label: string; enabled: boolean; onChange: (on: boolean) => void }) {
  const id = useId()
  return (
    <div className="settings-row">
      <label className="settings-name" htmlFor={id}>
        {label}
      </label>
      <Toggle id={id} checked={enabled} onChange={(event) => onChange(event.target.checked)} />
    </div>
  )
}

function Quiet({ hours }: { hours: Settings['quietHours'] }) {
  const id = useId()
  const hintId = useId()
  const set = useSetQuietHours()
  // What was typed and is not saved. A time that was not touched shows the saved one.
  const [typed, setTyped] = useState<Partial<Times>>({})
  const [malformed, setMalformed] = useState(false)

  function toggle(on: boolean) {
    setTyped({})
    setMalformed(false)
    set.mutate(on ? here(night) : null)
  }

  /** Saves what was typed, when the field is left or Enter is pressed. */
  function save(saved: QuietHours) {
    if (typed.from === undefined && typed.to === undefined) return
    const sent = { from: typed.from ?? saved.from, to: typed.to ?? saved.to }
    const wellFormed = timePattern.test(sent.from) && timePattern.test(sent.to)
    setMalformed(!wellFormed)
    if (!wellFormed) return
    set.mutate({ ...sent, timeZone: saved.timeZone }, {
      // A time typed again while this one was on its way stays.
      onSuccess: () =>
        setTyped((now) => ({
          from: now.from === sent.from ? undefined : now.from,
          to: now.to === sent.to ? undefined : now.to,
        })),
    })
  }

  const field = (saved: QuietHours, end: keyof Times) => {
    const value = typed[end] ?? saved[end]
    return (
      <TextField
        aria-label={`Quiet hours ${end}`}
        aria-invalid={malformed && !timePattern.test(value)}
        inputMode="numeric"
        maxLength={5}
        value={value}
        onChange={(event) => setTyped((now) => ({ ...now, [end]: event.target.value }))}
        onBlur={() => save(saved)}
        onKeyDown={(event) => event.key === 'Enter' && save(saved)}
      />
    )
  }

  return (
    <>
      <div className="settings-row">
        <div>
          <label className="settings-name" htmlFor={id}>
            Quiet hours
          </label>
          <Typography variant="body-sm" color="secondary" className="settings-hint" id={hintId}>
            One summary follows when they end
            {hours && hours.timeZone !== localZone() && `. Times are in ${hours.timeZone}`}
          </Typography>
        </div>
        <div className="settings-quiet">
          {hours && (
            <>
              {field(hours, 'from')}
              <span aria-hidden="true">to</span>
              {field(hours, 'to')}
            </>
          )}
          <Toggle
            id={id}
            aria-describedby={hintId}
            checked={hours !== undefined}
            onChange={(event) => toggle(event.target.checked)}
          />
        </div>
      </div>
      {/* Present before it has text, because a screen reader announces a change to it. */}
      <Typography variant="body-sm" role="alert" className="settings-hint">
        {malformed && 'Write each time as hours and minutes, such as 22:00.'}
        {set.error && <ActionRefusal error={set.error} />}
      </Typography>
    </>
  )
}
