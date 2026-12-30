import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { ApiProvider } from '../../api/provider.tsx'
import { browserHost, type Host } from '../../host/index.ts'
import { Settings } from './settings.tsx'

const announced = () =>
  screen
    .getAllByRole('alert')
    .map((alert) => alert.textContent)
    .join('')
const reason = 'The settings could not be saved.'
const failsOnce = () => vi.fn(async () => {}).mockRejectedValueOnce(new Error(reason))

test.each<{ name: string; failing: (call: () => Promise<void>) => Partial<Host>; role: string; control: string }>([
  { name: 'the appearance', failing: (call) => ({ setAppearance: call }), role: 'radio', control: 'Dark' },
  { name: 'opening at login', failing: (call) => ({ setOpenAtLogin: call }), role: 'switch', control: 'Open at login' },
  { name: 'mock data', failing: (call) => ({ setMockData: call }), role: 'switch', control: 'Use mock data' },
])('a change to $name that fails announces its reason, until one works', async ({ failing, role, control }) => {
  const onStateChange = vi.fn()
  // The connection stays unread, so that only the host's calls are announced.
  const fetch = () => new Promise<Response>(() => {})
  const host = {
    ...browserHost(),
    connection: async () => ({ address: 'http://127.0.0.1:5000' }),
    ...failing(failsOnce()),
  }
  render(
    <ApiProvider host={host} fetch={fetch}>
      <Settings
        host={host}
        state={{
          mockData: false,
          signedIn: true,
          appearance: 'system',
          openAtLogin: false,
          versions: { app: 'dev', daemon: 'dev' },
          repositories: null,
        }}
        onStateChange={onStateChange}
      />
    </ApiProvider>,
  )
  const input = screen.getByRole<HTMLInputElement>(role, { name: control })
  expect(announced()).toBe('')

  await userEvent.click(input)
  await expect.poll(() => announced()).toBe(reason)
  expect(input.checked).toBe(false)
  expect(onStateChange).not.toHaveBeenCalled()

  await userEvent.click(input)
  await expect.poll(() => announced()).toBe('')
})
