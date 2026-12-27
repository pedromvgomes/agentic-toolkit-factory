import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { browserHost, type Host } from '../../host/index.ts'
import { Settings } from './settings.tsx'

const reason = 'The settings could not be saved.'
const failsOnce = () => vi.fn(async () => {}).mockRejectedValueOnce(new Error(reason))

test.each<{ name: string; call: keyof Host; role: string; control: string }>([
  { name: 'the appearance', call: 'setAppearance', role: 'radio', control: 'Dark' },
  { name: 'opening at login', call: 'setOpenAtLogin', role: 'switch', control: 'Open at login' },
  { name: 'mock data', call: 'setMockData', role: 'switch', control: 'Use mock data' },
])('a change to $name that fails announces its reason, until one works', async ({ call, role, control }) => {
  const onStateChange = vi.fn()
  render(
    <Settings
      host={{ ...browserHost(), [call]: failsOnce() }}
      state={{
        mockData: false,
        signedIn: true,
        appearance: 'system',
        openAtLogin: false,
        versions: { app: 'dev', daemon: 'dev' },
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
