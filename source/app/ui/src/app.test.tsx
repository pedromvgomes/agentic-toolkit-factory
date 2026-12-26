import { render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { App } from './app.tsx'
import { browserHost, type HostState } from './host/index.ts'

afterEach(() => localStorage.clear())

const hostIn = (state: Partial<HostState>) => ({
  ...browserHost(),
  readState: async () => ({ mockData: false, signedIn: false, appearance: 'system' as const, ...state }),
})

test('the real Factory with nobody signed in shows the sign-in screen', async () => {
  render(<App host={browserHost()} />)

  expect(await screen.findByRole('heading', { level: 1, name: 'Agentic Toolkit Factory' })).toBeDefined()
})

test.each([{ mockData: true }, { signedIn: true }, { mockData: true, signedIn: true }])(
  'there is no sign-in screen with %o',
  async (state) => {
    const { container } = render(<App host={hostIn(state)} />)

    await expect.poll(() => container.firstChild).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Sign in with Google' })).toBeNull()
  },
)

test('the page has the appearance the host keeps', async () => {
  const { container } = render(<App host={hostIn({ appearance: 'dark' })} />)

  await screen.findByRole('main')
  expect(container.querySelector('.factory-root')?.getAttribute('data-vpg-mode')).toBe('dark')
})
