import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ApiProvider } from '../../api/provider.tsx'
import { browserHost, type Host, type UpdateState } from '../../host/index.ts'
import { Settings } from './settings.tsx'

const textOf = (role: string) =>
  screen
    .getAllByRole(role)
    .map((element) => element.textContent)
    .join('')
const announced = () => textOf('alert')
const reason = 'The settings could not be saved.'
const failsOnce = () => vi.fn(async () => {}).mockRejectedValueOnce(new Error(reason))

function renderSettings(overrides: Partial<Host>, onStateChange = () => {}) {
  // The connection stays unread, so that only the host's calls are announced.
  const fetch = () => new Promise<Response>(() => {})
  const host = {
    ...browserHost(),
    connection: async () => ({ address: 'http://127.0.0.1:5000' }),
    ...overrides,
  }
  render(
    <ApiProvider host={host} fetch={fetch}>
      <Settings
        host={host}
        state={{
          mockData: false,
          signedIn: true,
          email: 'me@example.com',
          appearance: 'system',
          openAtLogin: false,
          versions: { app: 'dev', daemon: 'dev' },
          repositories: null,
        }}
        onStateChange={onStateChange}
        choose={async () => {}}
      />
    </ApiProvider>,
  )
}

test.each<{ name: string; failing: (call: () => Promise<void>) => Partial<Host>; role: string; control: string }>([
  { name: 'the appearance', failing: (call) => ({ setAppearance: call }), role: 'radio', control: 'Dark' },
  { name: 'opening at login', failing: (call) => ({ setOpenAtLogin: call }), role: 'switch', control: 'Open at login' },
  { name: 'mock data', failing: (call) => ({ setMockData: call }), role: 'switch', control: 'Use mock data' },
])('a change to $name that fails announces its reason, until one works', async ({ failing, role, control }) => {
  const onStateChange = vi.fn()
  renderSettings(failing(failsOnce()), onStateChange)
  const input = screen.getByRole<HTMLInputElement>(role, { name: control })
  expect(announced()).toBe('')

  await userEvent.click(input)
  await expect.poll(() => announced()).toBe(reason)
  expect(input.checked).toBe(false)
  expect(onStateChange).not.toHaveBeenCalled()

  await userEvent.click(input)
  await expect.poll(() => announced()).toBe('')
})

const status = () => textOf('status')
const button = (name: string) => screen.queryByRole('button', { name })
const available: UpdateState = { state: 'available', version: '1.2.3' }

test('checking now offers what it finds, and says when it finds nothing', async () => {
  let found = { state: 'none' } as UpdateState
  renderSettings({ updateState: async () => found, checkForUpdate: async () => found })
  expect(status()).toBe('')

  await userEvent.click(screen.getByRole('button', { name: 'Check now' }))
  await expect.poll(status).toBe('No newer version was found.')
  expect(button('Install update 1.2.3')).toBeNull()

  found = available
  await userEvent.click(screen.getByRole('button', { name: 'Check now' }))
  await expect.poll(status).toBe('Version 1.2.3 is available.')
  expect(button('Install update 1.2.3')).not.toBeNull()
})

test('a check says it is looking until it is answered', async () => {
  renderSettings({ checkForUpdate: () => new Promise<UpdateState>(() => {}) })

  await userEvent.click(screen.getByRole('button', { name: 'Check now' }))

  await expect.poll(status).toBe('Looking for a newer version…')
})

test('a check that fails takes back that no newer version was found', async () => {
  const checkForUpdate = vi
    .fn<Host['checkForUpdate']>()
    .mockResolvedValueOnce({ state: 'none' })
    .mockRejectedValueOnce(new Error(reason))
  renderSettings({ checkForUpdate })
  await userEvent.click(screen.getByRole('button', { name: 'Check now' }))
  await expect.poll(status).toBe('No newer version was found.')

  await userEvent.click(screen.getByRole('button', { name: 'Check now' }))

  await expect.poll(() => announced()).toBe(reason)
  expect(status()).toBe('')
})

test('a check that fails announces its reason', async () => {
  renderSettings({ checkForUpdate: () => Promise.reject(new Error('Looking for an update failed: offline')) })

  await userEvent.click(screen.getByRole('button', { name: 'Check now' }))

  await expect.poll(() => announced()).toBe('Looking for an update failed: offline')
  expect(status()).toBe('')
})

test('an install shows its progress and why it failed, and can be tried again', async () => {
  let update = available as UpdateState
  const installUpdate = vi.fn(async () => {
    update = { state: 'installing', version: '1.2.3', percent: 40 }
  })
  renderSettings({ updateState: async () => update, installUpdate })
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

test('an install shows as started without waiting for the page to ask again', async () => {
  // The interval never fires, so only the install itself can bring the new state.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  let update = available as UpdateState
  renderSettings({
    updateState: async () => update,
    installUpdate: async () => {
      update = { state: 'installing', version: '1.2.3', percent: null }
    },
  })
  await expect.poll(status).toBe('Version 1.2.3 is available.')

  await userEvent.click(screen.getByRole('button', { name: 'Install update 1.2.3' }))

  await expect.poll(status).toBe('Installing version 1.2.3. The app starts again when it is done.')
})
