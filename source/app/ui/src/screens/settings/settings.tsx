import './settings.css'
import { SegmentedControl, Toggle, Typography } from '@vipengele/react-ui'
import { type ReactNode, useId } from 'react'
import type { Appearance } from '../../theme/index.ts'
import { Page } from '../page.tsx'
import type { ScreenProps } from '../screen.ts'

const appearances: { value: Appearance; label: string }[] = [
  { value: 'system', label: 'Same as the Mac' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

export function Settings({ host, state, onStateChange }: ScreenProps) {
  const appearanceId = useId()
  const mockDataId = useId()
  const mockDataHintId = useId()

  async function setAppearance(value: string) {
    await host.setAppearance(value as Appearance)
    onStateChange()
  }

  return (
    <Page title="Settings" subtitle="For this Mac, except where it says otherwise">
      <Section title="Appearance">
        <div className="settings-row">
          <span className="settings-name" id={appearanceId}>
            Light or dark
          </span>
          <SegmentedControl
            aria-labelledby={appearanceId}
            options={appearances}
            value={state.appearance}
            onChange={setAppearance}
          />
        </div>
      </Section>
      <Section title="This app">
        <div className="settings-row">
          <div>
            <label className="settings-name" htmlFor={mockDataId}>
              Use mock data
            </label>
            <Typography variant="body-sm" color="secondary" className="settings-hint" id={mockDataHintId}>
              Try every screen with made-up data. Nothing real is read or changed.
            </Typography>
          </div>
          <Toggle
            id={mockDataId}
            aria-describedby={mockDataHintId}
            checked={state.mockData}
            onChange={(event) => host.setMockData(event.target.checked)}
          />
        </div>
      </Section>
    </Page>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-section">
      <Typography variant="body-lg" as="h2" weight="bold" className="settings-title">
        {title}
      </Typography>
      <div>{children}</div>
    </section>
  )
}
