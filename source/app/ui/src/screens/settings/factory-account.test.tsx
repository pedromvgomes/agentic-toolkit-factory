import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { browserHost, type Host } from '../../host/index.ts'
import { FactoryAccount } from './factory-account.tsx'

function renderAccount(signOut: Host['signOut'], email?: string) {
  const onStateChange = vi.fn()
  render(<FactoryAccount host={{ ...browserHost(), signOut }} email={email} onStateChange={onStateChange} />)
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

test('an address that is not known yet is asked for', () => {
  const onStateChange = renderAccount(vi.fn())

  expect(screen.getByText('Signed in with Google')).toBeDefined()
  expect(onStateChange).toHaveBeenCalledOnce()
})

test('a sign-out that fails announces its reason and stays', async () => {
  const onStateChange = renderAccount(() => Promise.reject(new Error('Sign out again.')), 'me@example.com')

  await userEvent.click(signOutButton())

  await expect.poll(() => screen.getByRole('alert').textContent).toBe('Sign out again.')
  expect(onStateChange).not.toHaveBeenCalled()
})
