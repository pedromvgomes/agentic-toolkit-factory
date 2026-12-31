import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { App } from './app.tsx'
import { browserHost, type Host } from './host/index.ts'

afterEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/')
  vi.useRealTimers()
})

/** The browser host, where loading the window again is mounting the app again. */
function renderApp(stored: Record<string, string> = {}) {
  for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value)
  const host = browserHost(() => {
    view.unmount()
    view = render(<App host={host} />)
  })
  let view = render(<App host={host} />)
}

const onMockData = { 'factory.mockData': 'true' }
const signedIn = { 'factory.signedIn': 'true' }

const signInButton = () => screen.findByRole('button', { name: 'Sign in with Google' })

test('the real Factory with nobody signed in shows the sign-in screen', async () => {
  renderApp()

  expect(await signInButton()).toBeDefined()
  expect(screen.queryByRole('navigation')).toBeNull()
})

test.each([
  { name: 'nobody signed in', stored: onMockData },
  { name: 'somebody signed in', stored: { ...onMockData, ...signedIn } },
])('mock data with $name shows the app with the label', async ({ stored }) => {
  renderApp(stored)

  expect(await screen.findByRole('button', { name: 'Mock data' })).toBeDefined()
  expect(screen.getByRole('navigation', { name: 'Main' })).toBeDefined()
  expect(screen.getByText('GitHub, Claude and the Factory are not used')).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Sign in with Google' })).toBeNull()
})

test('the real Factory with somebody signed in shows the app without the label', async () => {
  renderApp(signedIn)

  expect(await screen.findByRole('navigation', { name: 'Main' })).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Mock data' })).toBeNull()
  expect(screen.queryByText('GitHub, Claude and the Factory are not used')).toBeNull()
})

test('a host whose state cannot be read is reported', async () => {
  const host = { ...browserHost(), readState: () => Promise.reject(new Error('Storage is blocked.')) }
  render(<App host={host} />)

  expect((await screen.findByRole('alert')).textContent).toBe('The app could not start: Storage is blocked.')
})

test('a later read of the state that fails keeps the app on the last state', async () => {
  window.location.hash = '#/settings'
  localStorage.setItem('factory.signedIn', 'true')
  const host = browserHost()
  const blocked = vi.fn(() => Promise.reject(new Error('Storage is blocked.')))
  let fails = false
  render(<App host={{ ...host, readState: () => (fails ? blocked() : host.readState()) }} />)
  const dark = await screen.findByRole('radio', { name: 'Dark' })
  fails = true

  await userEvent.click(dark)
  await expect.poll(() => blocked.mock.calls.length).toBeGreaterThan(0)
  await act(async () => {})

  expect(screen.queryByText(/The app could not start/)).toBeNull()
  expect(screen.getByRole('navigation', { name: 'Main' })).toBeDefined()

  fails = false
  await userEvent.click(screen.getByRole('radio', { name: 'Light' }))
  await expect.poll(() => document.querySelector('.factory-root')?.getAttribute('data-vpg-mode')).toBe('light')
})

test('the screen that says the app could not start moves the Mac window', async () => {
  const host = { ...browserHost(), readState: () => Promise.reject(new Error('Storage is blocked.')) }
  render(<App host={host} />)

  expect((await screen.findByRole('alert')).parentElement?.hasAttribute('data-tauri-drag-region')).toBe(true)
})

test('a host whose state cannot be read offers to turn mock data off, and says why it could not', async () => {
  const setMockData = vi.fn(() => Promise.reject(new Error('The settings could not be saved.')))
  const failure = Object.assign(new Error('The daemon ended.'), { mockData: true })
  const host = { ...browserHost(), readState: () => Promise.reject(failure), setMockData }
  render(<App host={host} />)

  await userEvent.click(await screen.findByRole('button', { name: 'Turn mock data off' }))

  expect(setMockData).toHaveBeenCalledExactlyOnceWith(false)
  await expect
    .poll(() => screen.getAllByRole('alert').map((alert) => alert.textContent))
    .toEqual(['The app could not start: The daemon ended.', 'The settings could not be saved.'])
})

test('a real Factory that could not start is tried again', async () => {
  const setMockData = vi.fn(async () => {})
  const host = { ...browserHost(), readState: () => Promise.reject(new Error('The daemon ended.')), setMockData }
  render(<App host={host} />)

  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))

  expect(setMockData).toHaveBeenCalledExactlyOnceWith(false)
  expect(screen.queryByRole('button', { name: 'Turn mock data off' })).toBeNull()
})

test('the sign-in screen says why the last sign-in ended', async () => {
  const readState = async () => ({ ...(await browserHost().readState()), signInProblem: 'Sign in again.' })
  render(<App host={{ ...browserHost(), readState }} />)

  expect((await screen.findByRole('alert')).textContent).toBe('Sign in again.')
})

test('a sign-in under way at the first read is followed to the window, past a read that fails', async () => {
  vi.useFakeTimers()
  const state = await browserHost().readState()
  const readState = vi
    .fn<Host['readState']>(async () => ({ ...state, signedIn: true }))
    .mockResolvedValueOnce({ ...state, signingIn: true })
    .mockRejectedValueOnce(new Error('The Factory cannot be reached.'))
  render(<App host={{ ...browserHost(), readState }} />)
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(screen.getByRole('status').textContent).toBe('Finish in the browser.')

  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(readState).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('status').textContent).toBe('Finish in the browser.')

  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(screen.getByRole('navigation', { name: 'Main' })).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Sign in with Google' })).toBeNull()
})

test('the app opens on Floor', async () => {
  renderApp(signedIn)

  expect(await screen.findByRole('heading', { level: 1, name: 'Floor' })).toBeDefined()
  expect(window.location.hash).toBe('#/floor')
})

test('switching mock data off in Settings leads to the sign-in screen', async () => {
  window.location.hash = '#/settings'
  renderApp(onMockData)

  await userEvent.click(await screen.findByRole('switch', { name: 'Use mock data' }))

  expect(await signInButton()).toBeDefined()
})

test('the label opens a panel by keyboard, which Escape closes, returning focus', async () => {
  renderApp(onMockData)
  const label = await screen.findByRole('button', { name: 'Mock data' })

  label.focus()
  await userEvent.keyboard('{Enter}')
  expect(await screen.findByRole('dialog', { name: 'Mock data' })).toBeDefined()
  expect(label.getAttribute('aria-expanded')).toBe('true')

  await userEvent.keyboard('{Escape}')
  await expect.poll(() => screen.queryByRole('dialog')).toBeNull()
  await expect.poll(() => document.activeElement).toBe(label)
})

test('switching mock data off in the panel of the label leads to the sign-in screen', async () => {
  renderApp(onMockData)

  await userEvent.click(await screen.findByRole('button', { name: 'Mock data' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Use the real Factory' }))

  expect(await signInButton()).toBeDefined()
})

test('the appearance chosen in Settings is kept and applied to the page', async () => {
  window.location.hash = '#/settings'
  renderApp(signedIn)
  const same = await screen.findByRole<HTMLInputElement>('radio', { name: 'Same as the Mac' })
  expect(same.checked).toBe(true)
  expect(screen.getByRole('radiogroup', { name: 'Light or dark' })).toBeDefined()

  await userEvent.click(screen.getByRole('radio', { name: 'Dark' }))

  await expect.poll(() => document.querySelector('.factory-root')?.getAttribute('data-vpg-mode')).toBe('dark')
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Dark' }).checked).toBe(true)
  expect(localStorage.getItem('factory.appearance')).toBe('dark')
  expect(screen.getByRole('radio', { name: 'Light' })).toBeDefined()
})

test('an answer about the state that a later read overtook is ignored', async () => {
  window.location.hash = '#/settings'
  localStorage.setItem('factory.signedIn', 'true')
  const host = browserHost()
  const release: (() => void)[] = []
  let hold = false
  const readState = async () => {
    const state = await host.readState()
    if (hold) await new Promise<void>((resolve) => release.push(resolve))
    return state
  }
  render(<App host={{ ...host, readState }} />)
  const dark = await screen.findByRole('radio', { name: 'Dark' })
  hold = true
  await userEvent.click(dark)
  await userEvent.click(screen.getByRole('radio', { name: 'Light' }))
  await expect.poll(() => release.length).toBe(2)

  await act(async () => release[1]())
  await act(async () => release[0]())

  expect(document.querySelector('.factory-root')?.getAttribute('data-vpg-mode')).toBe('light')
})

test('Settings shows the versions, and keeps whether the app opens at login', async () => {
  window.location.hash = '#/settings'
  renderApp(signedIn)
  const openAtLogin = await screen.findByRole<HTMLInputElement>('switch', { name: 'Open at login' })
  expect(openAtLogin.checked).toBe(false)
  expect(screen.getByText('App dev, daemon dev')).toBeDefined()

  await userEvent.click(openAtLogin)

  await expect.poll(() => openAtLogin.checked).toBe(true)
  expect(localStorage.getItem('factory.openAtLogin')).toBe('true')

  await userEvent.click(openAtLogin)

  await expect.poll(() => openAtLogin.checked).toBe(false)
  expect(localStorage.getItem('factory.openAtLogin')).toBe('false')
})
