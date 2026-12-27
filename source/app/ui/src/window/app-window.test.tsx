import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { expect, test } from 'vitest'
import { browserHost } from '../host/index.ts'
import { AppWindow } from './app-window.tsx'

const entries = [
  ['Floor', '/floor'],
  ['New work', '/new-work'],
  ['Detailing', '/detailing'],
  ['Backlog', '/backlog'],
  ['Stopped items', '/stopped-items'],
  ['Pull requests', '/pull-requests'],
  ['Merge', '/merge'],
  ['Deferred findings', '/deferred-findings'],
  ['Executions', '/executions'],
  ['Dispatch', '/dispatch'],
  ['Usage', '/usage'],
  ['Repositories', '/repositories'],
  ['Settings', '/settings'],
] as const

const renderAt = (address: string) =>
  render(
    <MemoryRouter initialEntries={[address]}>
      <AppWindow
        host={browserHost()}
        state={{
          mockData: false,
          signedIn: true,
          appearance: 'system',
          openAtLogin: false,
          versions: { app: 'dev', daemon: 'dev' },
        }}
        onStateChange={() => {}}
      />
    </MemoryRouter>,
  )

const links = () => within(screen.getByRole('navigation', { name: 'Main' })).getAllByRole('link')

test('the sidebar has the thirteen entries in order, each with its address', () => {
  renderAt('/floor')

  expect(links().map((link) => [link.textContent, link.getAttribute('href')])).toEqual(entries)
})

test.each(entries)('%s leads to its address and is the only entry marked current there', async (name, address) => {
  renderAt('/nowhere')

  await userEvent.click(within(screen.getByRole('navigation')).getByRole('link', { name }))

  const current = links().filter((link) => link.getAttribute('aria-current') === 'page')
  expect(current.map((link) => link.getAttribute('href'))).toEqual([address])
  expect(screen.getByRole('heading', { level: 1, name })).toBeDefined()
})

test('an entry is followed with the keyboard', async () => {
  renderAt('/floor')

  screen.getByRole('link', { name: 'Merge' }).focus()
  await userEvent.keyboard('{Enter}')

  expect(screen.getByRole('heading', { level: 1, name: 'Merge' })).toBeDefined()
})

test('an entry without a screen says that it is not built', () => {
  renderAt('/usage')

  expect(screen.getByRole('heading', { level: 1, name: 'Usage' })).toBeDefined()
  expect(screen.getByText('This screen is not built yet.')).toBeDefined()
})

test('an unknown address says so and links to Floor', async () => {
  renderAt('/nowhere')
  expect(screen.getByText('There is no such screen.', { exact: false })).toBeDefined()

  await userEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'Floor' }))

  expect(screen.getByRole('heading', { level: 1, name: 'Floor' })).toBeDefined()
})
