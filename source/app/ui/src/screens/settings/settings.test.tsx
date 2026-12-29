import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { browserHost, type Host } from '../../host/index.ts'
import { Settings } from './settings.tsx'

const reason = 'The settings could not be saved.'
const failsOnce = () => vi.fn(async () => {}).mockRejectedValueOnce(new Error(reason))

test.each<{ name: string; failing: (call: () => Promise<void>) => Partial<Host>; role: string; control: string }>([
  { name: 'the appearance', failing: (call) => ({ setAppearance: call }), role: 'radio', control: 'Dark' },
  { name: 'opening at login', failing: (call) => ({ setOpenAtLogin: call }), role: 'switch', control: 'Open at login' },
  { name: 'mock data', failing: (call) => ({ setMockData: call }), role: 'switch', control: 'Use mock data' },
])('a change to $name that fails announces its reason, until one works', async ({ failing, role, control }) => {
  const onStateChange = vi.fn()
  render(
    <Settings
      host={{ ...browserHost(), ...failing(failsOnce()) }}
      state={{
        mockData: false,
        signedIn: true,
        appearance: 'system',
        openAtLogin: false,
        versions: { app: 'dev', daemon: 'dev' },
        repositories: null,
      }}
      onStateChange={onStateChange}
    />,
  )
  const input = screen.getByRole<HTMLInputElement>(role, { name: control })
  expect(screen.getByRole('alert').textContent).toBe('')

  await userEvent.click(input)
  await expect.poll(() => screen.getByRole('alert').textContent).toBe(reason)
  expect(input.checked).toBe(false)
  expect(onStateChange).not.toHaveBeenCalled()

  await userEvent.click(input)
  await expect.poll(() => screen.getByRole('alert').textContent).toBe('')
})
