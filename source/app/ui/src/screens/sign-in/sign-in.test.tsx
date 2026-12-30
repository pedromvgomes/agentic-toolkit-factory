import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import type { Host } from '../../host/index.ts'
import { SignIn } from './sign-in.tsx'

const fakeHost = (part: Partial<Host> = {}): Host => ({
  readState: vi.fn(),
  setMockData: vi.fn(async () => {}),
  signIn: vi.fn(async () => {}),
  signOut: vi.fn(),
  setAppearance: vi.fn(),
  setOpenAtLogin: vi.fn(),
  setRepositories: vi.fn(),
  openGitHub: vi.fn(),
  connection: vi.fn(),
  updateState: vi.fn(),
  checkForUpdate: vi.fn(),
  installUpdate: vi.fn(),
  ...part,
})

test('trying it with mock data turns mock data on', async () => {
  const host = fakeHost()
  render(<SignIn host={host} onSignedIn={() => {}} />)

  await userEvent.click(screen.getByRole('button', { name: 'Try it with mock data' }))

  expect(host.setMockData).toHaveBeenCalledWith(true)
})

test('a sign-in that fails announces its reason', async () => {
  const onSignedIn = vi.fn()
  const host = fakeHost({ signIn: () => Promise.reject(new Error('Google said no.')) })
  render(<SignIn host={host} onSignedIn={onSignedIn} />)
  expect(screen.getByRole('alert').textContent).toBe('')

  await userEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }))

  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Google said no.'))
  expect(onSignedIn).not.toHaveBeenCalled()
})

test('a second sign-in empties the reason the first one failed', async () => {
  const signIn = vi.fn<Host['signIn']>().mockRejectedValueOnce(new Error('Google said no.'))
  signIn.mockReturnValueOnce(new Promise(() => {}))
  render(<SignIn host={fakeHost({ signIn })} onSignedIn={() => {}} />)
  const button = screen.getByRole('button', { name: 'Sign in with Google' })
  await userEvent.click(button)
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Google said no.'))

  await userEvent.click(button)

  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(''))
})

test('a sign-in that works is reported', async () => {
  const onSignedIn = vi.fn()
  render(<SignIn host={fakeHost()} onSignedIn={onSignedIn} />)

  await userEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }))

  expect(onSignedIn).toHaveBeenCalledOnce()
})

test('trying mock data that fails announces its reason, until it works', async () => {
  const setMockData = vi.fn(async () => {}).mockRejectedValueOnce(new Error('The settings could not be saved.'))
  render(<SignIn host={fakeHost({ setMockData })} onSignedIn={() => {}} />)
  const button = screen.getByRole('button', { name: 'Try it with mock data' })

  await userEvent.click(button)
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The settings could not be saved.'))

  await userEvent.click(button)
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(''))
})

test('a sign-in says to finish in the browser while it waits, without the earlier reason', async () => {
  let finish = () => {}
  const signIn = () => new Promise<void>((resolve) => (finish = resolve))
  render(<SignIn host={fakeHost({ signIn })} problem="The sign-in was not finished in time." onSignedIn={() => {}} />)
  expect(screen.getByRole('alert').textContent).toBe('The sign-in was not finished in time.')
  expect(screen.getByRole('status').textContent).toBe('')

  await userEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }))

  expect(screen.getByRole('status').textContent).toBe('Finish in the browser.')
  expect(screen.getByRole('alert').textContent).toBe('')
  await act(async () => finish())
  expect(screen.getByRole('status').textContent).toBe('')
})
