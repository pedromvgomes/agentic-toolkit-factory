import { render, screen } from '@testing-library/react'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { afterEach, expect, test } from 'vitest'
import { App } from '../app.tsx'
import { tauriHost } from './tauri-host.ts'

afterEach(clearMocks)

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

test('signing in says that this version cannot', async () => {
  const calls = shell()

  await expect(tauriHost().signIn()).rejects.toThrow(new Error('This version of the app cannot sign in yet.'))
  expect(calls).toEqual([])
})
