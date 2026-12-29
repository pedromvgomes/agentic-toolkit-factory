import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { browserHost, type Host, type UpdateState } from '../../host/index.ts'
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

function renderUpdates(host: Partial<Host>) {
  render(
    <Settings
      host={{ ...browserHost(), ...host }}
      state={{
        mockData: false,
        signedIn: true,
        appearance: 'system',
        openAtLogin: false,
        versions: { app: '1.0.0', daemon: '1.0.0' },
      }}
      onStateChange={() => {}}
    />,
  )
}

const status = () => screen.getByRole('status').textContent
const button = (name: string) => screen.queryByRole('button', { name })
const available: UpdateState = { state: 'available', version: '1.2.3' }

test('checking now offers what it finds, and says when it finds nothing', async () => {
  let found = { state: 'none' } as UpdateState
  renderUpdates({ updateState: async () => found, checkForUpdate: async () => found })
  expect(status()).toBe('')

  await userEvent.click(screen.getByRole('button', { name: 'Check now' }))
  await expect.poll(status).toBe('No newer version was found.')
  expect(button('Install update 1.2.3')).toBeNull()

  found = available
  await userEvent.click(screen.getByRole('button', { name: 'Check now' }))
  await expect.poll(status).toBe('Version 1.2.3 is available.')
  expect(button('Install update 1.2.3')).not.toBeNull()
})

test('a check that fails announces its reason', async () => {
  renderUpdates({ checkForUpdate: () => Promise.reject(new Error('Looking for an update failed: offline')) })

  await userEvent.click(screen.getByRole('button', { name: 'Check now' }))

  await expect.poll(() => screen.getByRole('alert').textContent).toBe('Looking for an update failed: offline')
  expect(status()).toBe('')
})

test('an install shows its progress and why it failed, and can be tried again', async () => {
  let update = available as UpdateState
  const installUpdate = vi.fn(async () => {
    update = { state: 'installing', version: '1.2.3', percent: 40 }
  })
  renderUpdates({ updateState: async () => update, installUpdate })
  const install = () => screen.getByRole('button', { name: 'Install update 1.2.3' })

  await userEvent.click(await screen.findByRole('button', { name: 'Install update 1.2.3' }))

  const progress = await screen.findByRole('progressbar', { name: 'Installing update 1.2.3' })
  expect(progress.getAttribute('aria-valuenow')).toBe('40')
  expect(install().getAttribute('aria-disabled')).toBe('true')
  expect(screen.getByRole('button', { name: 'Check now' }).getAttribute('aria-disabled')).toBe('true')
  await userEvent.click(install())
  expect(installUpdate).toHaveBeenCalledOnce()

  // The page finds this by asking again.
  update = { state: 'failed', version: '1.2.3', reason: 'The download failed: offline' }
  await expect.poll(status, { timeout: 3000 }).toBe('The update to version 1.2.3 failed: The download failed: offline')
  expect(screen.queryByRole('progressbar')).toBeNull()

  await userEvent.click(install())
  expect(installUpdate).toHaveBeenCalledTimes(2)
})
