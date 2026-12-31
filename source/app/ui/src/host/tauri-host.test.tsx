import { render, screen } from '@testing-library/react'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { afterEach, expect, test, vi } from 'vitest'
import { App } from '../app.tsx'
import { tauriHost } from './tauri-host.ts'

afterEach(() => {
  clearMocks()
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const shellState = {
  mockData: true,
  appearance: 'dark',
  openAtLogin: true,
  versions: { app: '1.0.0', daemon: '1.0.1' },
  repositories: ['a/one'],
}

/** Stands in for the shell's commands, answering each with `answer`, and returns what was called. */
function shell(answer: (command: string) => unknown = () => null) {
  const calls: [string, unknown][] = []
  mockIPC((command, args) => {
    calls.push([command, args])
    return answer(command)
  })
  return calls
}

test('the state is the shell’s, with nobody signed in', async () => {
  const calls = shell(() => shellState)

  expect(await tauriHost().readState()).toEqual({ ...shellState, signedIn: false })
  expect(calls).toEqual([['read_state', {}]])
})

test('each change is a command of the shell', async () => {
  const calls = shell()
  const host = tauriHost()

  await host.setMockData(true)
  await host.setAppearance('light')
  await host.setOpenAtLogin(false)

  expect(calls).toEqual([
    ['set_mock_data', { on: true }],
    ['set_appearance', { appearance: 'light' }],
    ['set_open_at_login', { on: false }],
  ])
})

test('the choice of repositories and an address to open go to the shell', async () => {
  const calls = shell((command) => (command === 'open_github' ? true : null))
  const host = tauriHost()

  await host.setRepositories(['a/one'], true)
  await host.setRepositories(null, false)
  expect(await host.openGitHub('https://github.com/a/b')).toBe(true)

  expect(calls).toEqual([
    ['set_repositories', { names: ['a/one'], mockData: true }],
    ['set_repositories', { names: null, mockData: false }],
    ['open_github', { address: 'https://github.com/a/b' }],
  ])
})

test('the connection is the daemon’s', async () => {
  const connection = { address: 'http://127.0.0.1:5000', credential: 'secret' }
  const calls = shell(() => connection)

  expect(await tauriHost().connection()).toEqual(connection)
  expect(calls).toEqual([['connection', {}]])
})

test('there is no connection while no daemon runs', async () => {
  shell()

  expect(await tauriHost().connection()).toBeNull()
})

test('the update is the shell’s, checked and installed by its commands', async () => {
  const available = { state: 'available', version: '1.2.3' }
  const calls = shell((command) => (command === 'install_update' ? null : available))
  const host = tauriHost()

  expect(await host.updateState()).toEqual(available)
  expect(await host.checkForUpdate()).toEqual(available)
  await host.installUpdate()

  expect(calls).toEqual([
    ['update_state', {}],
    ['check_for_update', {}],
    ['install_update', {}],
  ])
})

test('a command that fails rejects with an Error that has its reason', async () => {
  shell(() => Promise.reject('The settings file cannot be written.'))

  await expect(tauriHost().setOpenAtLogin(true)).rejects.toStrictEqual(new Error('The settings file cannot be written.'))
})

test('a state the shell cannot read is reported by the page', async () => {
  shell(() => Promise.reject('The settings file is damaged.'))
  render(<App host={tauriHost()} />)

  expect((await screen.findByRole('alert')).textContent).toBe(
    'The app could not start: The settings file is damaged.',
  )
})

const connection = { address: 'http://127.0.0.1:5000', credential: 'secret' }
const onRealFactory = { ...shellState, mockData: false }

/** The shell on the real Factory, and a daemon whose session route gives `answers` in turn. */
function daemon(...answers: [body: unknown, status?: number][]) {
  shell((command) => (command === 'connection' ? connection : onRealFactory))
  const fetch = vi.fn(async (_address: string, _init: RequestInit) => {
    const [body, status = 200] = answers.length > 1 ? answers.shift()! : answers[0]
    return new Response(JSON.stringify(body), { status })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const methods = (fetch: ReturnType<typeof daemon>) => fetch.mock.calls.map(([, init]) => init.method)

test('the state has the daemon’s account, read from its route with its credential', async () => {
  const fetch = daemon([{ state: 'signed_in', email: 'me@example.com' }])

  expect(await tauriHost().readState()).toEqual({ ...onRealFactory, signedIn: true, email: 'me@example.com' })

  expect(fetch.mock.calls).toEqual([
    [`${connection.address}/daemon/v1/session`, { method: 'GET', headers: { authorization: 'Bearer secret' } }],
  ])
})

test('a sign-in waits, asking every second, until it is over', async () => {
  vi.useFakeTimers()
  const fetch = daemon([{ state: 'signing_in' }], [{ state: 'signing_in' }], [{ state: 'signed_in' }])
  const done = vi.fn()
  const signIn = tauriHost().signIn().then(done)

  await vi.advanceTimersByTimeAsync(999)
  expect(methods(fetch)).toEqual(['POST'])
  await vi.advanceTimersByTimeAsync(1)
  expect(methods(fetch)).toEqual(['POST', 'GET'])
  expect(done).not.toHaveBeenCalled()

  await vi.advanceTimersByTimeAsync(1000)
  await signIn
  expect(done).toHaveBeenCalledOnce()
})

test.each([
  { state: 'signed_out', code: 'not_configured', reason: 'No server is set.' },
  { state: 'signed_out', code: 'sign_in_failed', reason: 'The sign-in was not finished in time.' },
  { state: 'signed_out', code: 'server_unreachable', reason: 'The Factory cannot be reached.' },
  { state: 'signed_out', code: 'account_not_allowed', reason: 'This account is not allowed to use the Factory.' },
])('a sign-in that ends $state with $code rejects, and the state says why', async ({ state, code, reason }) => {
  const message = code === 'account_not_allowed' ? 'This account is not allowed.' : reason
  daemon([{ state, problem: { code, message } }])

  await expect(tauriHost().signIn()).rejects.toStrictEqual(new Error(reason))
  expect(await tauriHost().readState()).toMatchObject({ signedIn: false, signInProblem: reason })
})

test('a sign-in that ends signed in with a problem succeeds, and the state has the problem', async () => {
  const message = 'The sign-in could not be kept in the Keychain.'
  daemon([{ state: 'signed_in', problem: { code: 'sign_in_failed', message } }])

  await tauriHost().signIn()
  expect(await tauriHost().readState()).toMatchObject({ signedIn: true, signInProblem: message })
})

test('signing out asks the daemon, and rejects with why it could not', async () => {
  const fetch = daemon([{ state: 'signed_out' }], [{ code: 'sign_out_failed', detail: 'Sign out again.' }, 500])
  const host = tauriHost()

  await host.signOut()
  await expect(host.signOut()).rejects.toStrictEqual(new Error('Sign out again.'))

  expect(methods(fetch)).toEqual(['DELETE', 'DELETE'])
})

test('a daemon that does not answer is reported, in the mode the page last knew', async () => {
  shell((command) => (command === 'read_state' ? onRealFactory : null))

  await expect(tauriHost().readState()).rejects.toMatchObject({
    message: 'The Factory cannot be reached.',
    mockData: false,
  })

  await tauriHost().setMockData(true)
  shell(() => Promise.reject('The daemon ended.'))

  await expect(tauriHost().readState()).rejects.toMatchObject({ message: 'The daemon ended.', mockData: true })
})

test('a read that works keeps its mode for one that fails', async () => {
  shell(() => shellState)
  await tauriHost().readState()
  shell(() => Promise.reject('The daemon ended.'))

  await expect(tauriHost().readState()).rejects.toMatchObject({ mockData: true })
})

test('a failed read with no mode kept counts mock data as on', async () => {
  shell(() => Promise.reject('The daemon ended.'))

  await expect(tauriHost().readState()).rejects.toMatchObject({ mockData: true })
})
