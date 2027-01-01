import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from '@vipengele/react-ui'
import { MemoryRouter } from 'react-router'
import { expect, test, vi } from 'vitest'
import { ApiProvider } from '../api/provider.tsx'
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

const renderAt = (address: string, host = browserHost(), mockData = false, fetch?: typeof globalThis.fetch) =>
  render(
    <MemoryRouter initialEntries={[address]}>
      <ApiProvider host={host} fetch={fetch}>
        <AppWindow
          host={host}
          state={{
            mockData,
            signedIn: true,
            appearance: 'system',
            openAtLogin: false,
            versions: { app: 'dev', daemon: 'dev' },
            repositories: null,
          }}
          onStateChange={() => {}}
        />
      </ApiProvider>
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

test('a short message raised anywhere in the window shows', async () => {
  renderAt('/floor')

  act(() => void toast('A short message.'))

  expect((await screen.findAllByText('A short message.')).length).toBeGreaterThan(0)
})

test('leaving mock data that fails announces its reason in the panel, until it works', async () => {
  const setMockData = vi.fn(async () => {}).mockRejectedValueOnce(new Error('The settings could not be saved.'))
  renderAt('/floor', { ...browserHost(), setMockData }, true)
  await userEvent.click(screen.getByRole('button', { name: 'Mock data' }))
  const panel = await screen.findByRole('dialog', { name: 'Mock data' })
  const leave = within(panel).getByRole('button', { name: 'Use the real Factory' })

  await userEvent.click(leave)
  await expect.poll(() => within(panel).getByRole('alert').textContent).toBe('The settings could not be saved.')

  await userEvent.click(leave)
  await expect.poll(() => within(panel).getByRole('alert').textContent).toBe('')
})

test.each([
  ['Something new needs you', 'arrival'],
  ['Settle it elsewhere', 'settlement'],
  ['Settle everything', 'clearance'],
  ['Start over', 'reset'],
] as const)('"%s" in the mock data panel changes the mock inbox', async (name, change) => {
  const changeMockInbox = vi.fn(async () => {}).mockRejectedValueOnce(new Error('The Factory cannot be reached.'))
  renderAt('/usage', { ...browserHost(), changeMockInbox }, true)
  await userEvent.click(screen.getByRole('button', { name: 'Mock data' }))
  const panel = await screen.findByRole('dialog', { name: 'Mock data' })
  const button = within(panel).getByRole('button', { name })

  await userEvent.click(button)
  await expect.poll(() => within(panel).getByRole('alert').textContent).toBe('The Factory cannot be reached.')

  await userEvent.click(button)
  await expect.poll(() => within(panel).getByRole('alert').textContent).toBe('')
  expect(changeMockInbox.mock.calls).toEqual([[change], [change]])
})

test.each([
  { reachable: true, name: 'GitHub stops answering', change: 'outage' },
  { reachable: false, name: 'GitHub answers again', change: 'recovery' },
])('the panel offers "$name" by what the inbox says of GitHub', async ({ reachable, name, change }) => {
  const changeMockInbox = vi.fn(async () => {})
  const host = { ...browserHost(), connection: async () => ({ address: 'http://127.0.0.1:5000' }), changeMockInbox }
  const inbox = { github: { readAt: '2026-12-14T09:26:00Z', reachable }, items: [] }
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const body = new Request(input, init).url.includes('/repositories') ? { repositories: [] } : inbox
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
  }
  renderAt('/usage', host, true, fetch)
  await userEvent.click(screen.getByRole('button', { name: 'Mock data' }))
  const panel = await screen.findByRole('dialog', { name: 'Mock data' })

  await userEvent.click(await within(panel).findByRole('button', { name }))

  expect(changeMockInbox).toHaveBeenCalledExactlyOnceWith(change)
})
