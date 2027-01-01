import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { expect, test, vi } from 'vitest'
import { ApiProvider } from '../../api/provider.tsx'
import { browserHost, type HostState } from '../../host/index.ts'
import { AppWindow } from '../../window/app-window.tsx'

const readAt = '2026-12-14T09:26:00Z'
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const item = (number: number, rest: object = {}) => ({
  id: `inbox-${number}`,
  type: 'pr_to_merge',
  typeLabel: 'PR to merge',
  state: 'ready',
  repository: 'o/a',
  pullRequest: { repository: 'o/a', number, url: `https://github.com/o/a/pull/${number}` },
  title: `Thing ${number}`,
  reason: 'all green',
  since: '2026-12-14T09:14:00Z',
  holdsUpItems: 0,
  actions: [{ kind: 'merge', label: 'Merge', confirm: false }],
  ...rest,
})
const items = (count: number) => Array.from({ length: count }, (_, index) => item(index + 1))
const inbox = (body: object = {}) => ({ github: { readAt, reachable: true }, items: items(2), ...body })
const repositories = { repositories: ['o/a', 'o/b'].map((repository) => ({ repository, covered: true, needsYou: 0 })) }

type Answer = () => Response | Promise<Response>

interface Setup {
  kept?: string[] | null
  /** By the end of the address: `inbox`, `inbox?…` or `repositories`. */
  answers?: Record<string, Answer>
}

function Address() {
  return <output aria-label="Address">{useLocation().pathname}</output>
}

/** The window on the floor, over a daemon that gives these answers. */
function renderFloor({ kept = null, answers = {} }: Setup = {}) {
  let chosen = kept
  const host = {
    ...browserHost(),
    connection: async () => ({ address: 'http://127.0.0.1:5000' }),
    setRepositories: vi.fn(async (names: string[] | null, _mockData: boolean) => {
      chosen = names
    }),
    openGitHub: vi.fn(async () => true),
  }
  const all: Record<string, Answer> = {
    inbox: () => json(inbox()),
    repositories: () => json(repositories),
    'github/connection': () => json({ status: 'connected' }),
    ...answers,
  }
  const asked: string[] = []
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const { url } = new Request(input, init)
    const name = decodeURIComponent(url.slice(url.lastIndexOf('/api/v1/') + 8))
    asked.push(name)
    return (all[name] ?? all.inbox)()
  }
  function Harness() {
    const [kept, setKept] = useState(chosen)
    const versions = { app: 'dev', daemon: 'dev' }
    const state = { mockData: false, appearance: 'system', openAtLogin: false, versions, repositories: kept } as HostState
    return <AppWindow host={host} state={state} onStateChange={() => setKept(chosen)} />
  }
  render(
    <MemoryRouter initialEntries={['/floor']}>
      <ApiProvider host={host} fetch={fetch}>
        <Harness />
        <Address />
      </ApiProvider>
    </MemoryRouter>,
  )
  return { host, asked, answers: all }
}

const main = () => within(screen.getByRole('main'))
const heading = (name: string) => screen.findByRole('heading', { level: 1, name })
const address = () => screen.getByRole('status', { name: 'Address' }).textContent
const titles = () => main().queryAllByRole('listitem').map((row) => row.querySelector('.floor-title')?.textContent)
const never = () => new Promise<Response>(() => {})
const refused = () => json({ title: 'No.' }, 500)

test('the floor heads with the count, and reads the inbox once with the sidebar', async () => {
  const { asked } = renderFloor()

  expect(await heading('2 things need you')).toBeDefined()
  expect(await screen.findByText('Across 2 repositories, on the line from request to merge')).toBeDefined()
  expect(asked.filter((name) => name.startsWith('inbox'))).toEqual(['inbox'])
})

test('a row says what it is, why it waits and what it holds up', async () => {
  const stopped = item(3, {
    type: 'pr_to_settle',
    typeLabel: 'PR to settle',
    state: 'stopped',
    reason: 'build failed',
    holdsUpItems: 1,
  })
  const planning = item(4, { pullRequest: undefined, holdsUpItems: 3 })
  renderFloor({ answers: { inbox: () => json(inbox({ items: [stopped, planning] })) } })
  await heading('2 things need you')

  const [first, second] = main().getAllByRole('listitem')
  expect(first.textContent).toContain('PR to settle')
  expect(first.textContent).toContain('a#3, build failed, waited 12 min, holds up 1 item')
  expect(second.textContent).toContain('a, all green, waited 12 min, holds up 3 items')
  expect(within(second).queryByRole('link')).toBeNull()
})

test('only the top button is orange, and an action to confirm has an ellipsis', async () => {
  const confirmed = item(2, { actions: [{ kind: 'merge', label: 'Merge', confirm: true }] })
  renderFloor({ answers: { inbox: () => json(inbox({ items: [item(1), confirmed] })) } })
  await heading('2 things need you')

  const top = main().getByRole('button', { name: 'Merge, Thing 1' })
  const next = main().getByRole('button', { name: 'Merge…, Thing 2' })
  expect(top.classList.contains('factory-button-orange')).toBe(true)
  expect(next.classList.contains('factory-button-orange')).toBe(false)
  expect(next.textContent).toBe('Merge…')
})

test('a row button only goes to the entry that counts the row', async () => {
  renderFloor()

  await userEvent.click(await screen.findByRole('button', { name: 'Merge, Thing 2' }))

  expect(address()).toBe('/merge')
})

test('a pull request opens on GitHub', async () => {
  const { host } = renderFloor()
  await heading('2 things need you')

  await userEvent.click(main().getByRole('link', { name: 'a#1' }))

  expect(host.openGitHub).toHaveBeenCalledExactlyOnceWith('https://github.com/o/a/pull/1')
})

test('eight rows show, and the rest when asked for, with the focus on the first of them', async () => {
  renderFloor({ answers: { inbox: () => json(inbox({ items: items(11) })) } })
  await heading('11 things need you')
  expect(titles()).toHaveLength(8)

  await userEvent.click(main().getByRole('button', { name: 'Show the other 3' }))

  expect(titles()).toHaveLength(11)
  expect(document.activeElement).toBe(main().getByRole('button', { name: 'Merge, Thing 9' }))
  expect(main().queryByRole('button', { name: /^Show the other/ })).toBeNull()
})

test('"Oldest first" asks for that order and shows it, and the sidebar keeps its own read', async () => {
  const { asked } = renderFloor({
    answers: { 'inbox?order=oldest': () => json(inbox({ items: [item(2), item(1)] })) },
  })
  await heading('2 things need you')
  expect(titles()).toEqual(['Thing 1', 'Thing 2'])

  await userEvent.click(main().getByRole('radio', { name: 'Oldest first' }))

  await waitFor(() => expect(titles()).toEqual(['Thing 2', 'Thing 1']))
  expect(asked).toContain('inbox?order=oldest')
  expect(screen.getByRole('link', { name: 'Merge, 2 need you' })).toBeDefined()

  await userEvent.click(main().getByRole('radio', { name: 'Most blocking first' }))
  await waitFor(() => expect(titles()).toEqual(['Thing 1', 'Thing 2']))
})

test('"New work" opens New work', async () => {
  renderFloor()

  await userEvent.click(main().getByRole('button', { name: 'New work' }))

  expect(address()).toBe('/new-work')
})

test('⌘N opens New work while the floor is shown, and not from another screen', async () => {
  renderFloor()
  await heading('2 things need you')

  await userEvent.keyboard('n')
  expect(address()).toBe('/floor')
  await userEvent.keyboard('{Meta>}n{/Meta}')
  expect(address()).toBe('/new-work')

  await userEvent.click(screen.getByRole('link', { name: 'Usage' }))
  await userEvent.keyboard('{Meta>}n{/Meta}')
  expect(address()).toBe('/usage')
})

const elsewhere = { needsYou: 13, mostBlocking: item(9, { typeLabel: 'Decision to make' }) }
const narrowedInbox = (waiting: object[]) => () =>
  json(inbox({ items: items(1), elsewhere: { ...elsewhere, repositories: waiting } }))

test('a narrowed floor says what waits elsewhere, and "Show all" clears the choice', async () => {
  const { host } = renderFloor({
    kept: ['o/b'],
    answers: { 'inbox?repository=o/b': narrowedInbox([{ repository: 'o/a', needsYou: 13 }]) },
  })
  expect(await heading('1 thing needs you here')).toBeDefined()
  expect(screen.getByText('In b, on the line from request to merge')).toBeDefined()
  expect(main().getByText('13 more need you in a')).toBeDefined()
  expect(main().getByText(/^Most blocking:/).textContent).toBe('Most blocking: Decision to make, a#9, waiting for 12 min')

  await userEvent.click(main().getByRole('button', { name: 'Show all' }))

  expect(host.setRepositories).toHaveBeenCalledExactlyOnceWith(null, false)
  expect(await heading('2 things need you')).toBeDefined()
  expect(main().queryByText(/more need you/)).toBeNull()
  expect(document.activeElement).toBe(main().getByRole('button', { name: 'New work' }))
})

test('what waits in several repositories elsewhere is counted by repositories', async () => {
  const waiting = [
    { repository: 'o/a', needsYou: 12 },
    { repository: 'o/c', needsYou: 1 },
  ]
  renderFloor({ kept: ['o/b'], answers: { 'inbox?repository=o/b': narrowedInbox(waiting) } })

  expect(await screen.findByText('13 more need you in 2 repositories')).toBeDefined()
})

test('until the inbox answers the heading is "Floor" and the list says it is reading', async () => {
  renderFloor({ answers: { inbox: never } })

  expect(await heading('Floor')).toBeDefined()
  expect(main().getByText('Reading…')).toBeDefined()
  expect(main().queryByRole('list')).toBeNull()
})

test.each([
  { name: 'the inbox', kept: null, failing: 'inbox' },
  { name: 'the covered repositories a kept choice waits for', kept: ['o/b'], failing: 'repositories' },
])('a failed read of $name says so under "Floor", and is tried again', async ({ kept, failing }) => {
  const { answers } = renderFloor({ kept, answers: { [failing]: refused } })
  await waitFor(() => expect(main().getByRole('alert').textContent).toBe('The Factory answered with an error (500).'))
  expect(await heading('Floor')).toBeDefined()
  answers[failing] = () => json(failing === 'inbox' ? inbox() : repositories)

  await act(() => userEvent.click(main().getByRole('button', { name: 'Try again' })))

  await waitFor(() => expect(titles()).toEqual(['Thing 1', 'Thing 2']))
})
