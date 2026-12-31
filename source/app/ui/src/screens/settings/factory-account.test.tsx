import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { browserHost, type Host } from '../../host/index.ts'
import { FactoryAccount } from './factory-account.tsx'

afterEach(() => {
  vi.useRealTimers()
})

function renderAccount(signOut: Host['signOut'], email?: string, problem?: string) {
  const onStateChange = vi.fn()
  const host = { ...browserHost(), signOut }
  render(<FactoryAccount host={host} email={email} problem={problem} onStateChange={onStateChange} />)
  return onStateChange
}

const signOutButton = () => screen.getByRole('button', { name: 'Sign out' })

test('the account is named, and signing out reads the state again', async () => {
  const signOut = vi.fn(async () => {})
  const onStateChange = renderAccount(signOut, 'me@example.com')
  expect(screen.getByText('Signed in with Google as me@example.com')).toBeDefined()
  expect(onStateChange).not.toHaveBeenCalled()

  await userEvent.click(signOutButton())

  expect(signOut).toHaveBeenCalledOnce()
  expect(onStateChange).toHaveBeenCalledOnce()
})

test('an address that is not known yet is asked for every second until it is', () => {
  vi.useFakeTimers()
  const onStateChange = vi.fn()
  const account = (email?: string) => (
    <FactoryAccount host={browserHost()} email={email} onStateChange={onStateChange} />
  )
  const { rerender } = render(account())
  expect(screen.getByText('Signed in with Google')).toBeDefined()
  expect(onStateChange).toHaveBeenCalledTimes(1)

  vi.advanceTimersByTime(999)
  expect(onStateChange).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(1)
  expect(onStateChange).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(1000)
  expect(onStateChange).toHaveBeenCalledTimes(3)

  rerender(account('me@example.com'))
  vi.advanceTimersByTime(5000)
  expect(onStateChange).toHaveBeenCalledTimes(3)
})

test('leaving the screen ends the asking', () => {
  vi.useFakeTimers()
  const onStateChange = vi.fn()
  const { unmount } = render(<FactoryAccount host={browserHost()} onStateChange={onStateChange} />)

  unmount()
  vi.advanceTimersByTime(5000)

  expect(onStateChange).toHaveBeenCalledOnce()
})

test('a problem of the sign-in is shown until a sign-out fails with its own', async () => {
  renderAccount(() => Promise.reject(new Error('Sign out again.')), 'me@example.com', 'The sign-in could not be kept in the Keychain.')
  expect(screen.getByRole('alert').textContent).toBe('The sign-in could not be kept in the Keychain.')

  await userEvent.click(signOutButton())

  await expect.poll(() => screen.getByRole('alert').textContent).toBe('Sign out again.')
})

test('a sign-out that fails announces its reason and stays', async () => {
  const onStateChange = renderAccount(() => Promise.reject(new Error('Sign out again.')), 'me@example.com')

  await userEvent.click(signOutButton())

  await expect.poll(() => screen.getByRole('alert').textContent).toBe('Sign out again.')
  expect(onStateChange).not.toHaveBeenCalled()
})
