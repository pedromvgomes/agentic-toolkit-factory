import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { ApiProvider } from '../api/provider.tsx'
import { browserHost, type HostState } from '../host/index.ts'
import { Sidebar } from './sidebar.tsx'
import { useRepositoryChoice } from './use-repository-choice.ts'

afterEach(() => localStorage.clear())

const today = () => new Date(new Date().setHours(9, 26, 0, 0)).toISOString()
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const row = (repository: string, needsYou: number) => ({ repository, covered: true, needsYou })
const allRows = [row('o/a', 13), row('o/b', 5), row('o/c', 0)]
const merges = (count: number) => Array.from({ length: count }, () => ({ type: 'pr_to_merge' }))
const inbox = (body: object = {}) => ({ github: { readAt: today(), reachable: true }, items: merges(4), ...body })
const connected = { status: 'connected', account: { login: 'someone', url: '' }, unavailable: [] }

type Answer = () => Response | Promise<Response>

interface Setup {
  kept?: string[] | null
  mockData?: boolean
  /** By the end of the address: `inbox`, `inbox?repository=…`, `repositories` or `connection`. */
  answers?: Record<string, Answer>
  /** Runs before the choice is kept, which it is not when this fails. */
  setRepositories?: (names: string[] | null) => Promise<void>
}

/** The sidebar over a host that keeps the choice in memory, and a daemon that gives these answers. */
function renderSidebar({ kept = null, mockData = false, answers = {}, setRepositories }: Setup = {}) {
  let repositories = kept
  const set = vi.fn(async (names: string[] | null, _mockData: boolean) => {
    await setRepositories?.(names)
    repositories = names
  })
  const host = { ...browserHost(), connection: async () => ({ address: 'http://127.0.0.1:5000' }), setRepositories: set }
  const all: Record<string, Answer> = {
    inbox: () => json(inbox()),
    repositories: () => json({ repositories: allRows }),
    connection: () => json(connected),
    ...answers,
  }
  const asked: string[] = []
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const { url } = new Request(input, init)
    const name = decodeURIComponent(url.slice(url.lastIndexOf('/api/v1/') + 8)).replace('github/', '')
    asked.push(name)
    return (all[name] ?? all.inbox)()
  }
  function Harness() {
    const [chosen, setChosen] = useState(repositories)
    const state = { mockData, repositories: chosen } as HostState
    const saving = useRepositoryChoice(host, mockData, chosen, () => setChosen(repositories))
    return <Sidebar host={host} state={state} {...saving} />
  }
  render(
    <MemoryRouter>
      <ApiProvider host={host} fetch={fetch}>
        <Harness />
      </ApiProvider>
    </MemoryRouter>,
  )
  return { set, asked, answers: all }
}

const control = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name })
const box = (name: string) => screen.findByRole<HTMLInputElement>('checkbox', { name })
const boxes = () => screen.getAllByRole<HTMLInputElement>('checkbox').map(({ checked }) => checked)
const refused = () => json({ title: 'No.' }, 500)
const never = () => new Promise<Response>(() => {})

test.each([
  { kept: null, name: 'All repositories' },
  { kept: ['o/b'], name: 'b' },
  { kept: ['o/b', 'o/c'], name: '2 of 3 repositories' },
  { kept: ['o/gone'], name: 'All repositories' },
])('the control names the choice $kept as "$name"', async ({ kept, name }) => {
  renderSidebar({ kept })

  await waitFor(async () => expect((await control(name)).disabled).toBe(false))
})

test('the menu has every covered repository with its count, and what the choice applies to', async () => {
  renderSidebar({ kept: ['o/b', 'o/c'] })
  await userEvent.click(await control('2 of 3 repositories'))

  const menu = within(await screen.findByRole('dialog', { name: 'Choose repositories' }))
  expect(menu.getAllByRole('checkbox').map((input) => input.getAttribute('aria-label'))).toEqual([
    'All repositories, 18 need you',
    'a, 13 need you',
    'b, 5 need you',
    'c, 0 need you',
  ])
  expect(boxes()).toEqual([false, false, true, true])
  expect(menu.getByText(/^Applies to every screen and stays until you change it\./)).toBeDefined()
})

test('the menu is used with the keyboard', async () => {
  const { set } = renderSidebar()
  await waitFor(async () => expect((await control('All repositories')).disabled).toBe(false))
  const button = await control('All repositories')

  button.focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(async () => expect(document.activeElement).toBe(await box('All repositories, 18 need you')))
  expect(boxes()).toEqual([true, true, true, true])

  await userEvent.tab()
  await userEvent.keyboard(' ')
  await waitFor(() => expect(boxes()).toEqual([false, false, true, true]))
  expect(set).toHaveBeenLastCalledWith(['o/b', 'o/c'], false)

  await userEvent.keyboard(' ')
  await waitFor(() => expect(boxes()).toEqual([true, true, true, true]))
  expect(set).toHaveBeenLastCalledWith(null, false)

  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await waitFor(() => expect(document.activeElement).toBe(button))
})

test('"All repositories" in the menu chooses all', async () => {
  const { set } = renderSidebar({ kept: ['o/b'] })
  await userEvent.click(await control('b'))

  await userEvent.click(await box('All repositories, 18 need you'))

  expect(set).toHaveBeenLastCalledWith(null, false)
  await waitFor(() => expect(boxes()).toEqual([true, true, true, true]))
})

test.each([false, true])('a press is saved for the mode the page shows, mock data %s', async (mockData) => {
  const { set } = renderSidebar({ mockData })
  await waitFor(async () => expect((await control('All repositories')).disabled).toBe(false))
  await userEvent.click(await control('All repositories'))

  await userEvent.click(await box('a, 13 need you'))

  expect(set).toHaveBeenCalledExactlyOnceWith(['o/b', 'o/c'], mockData)
})

test('a choice that cannot be kept says why and changes nothing', async () => {
  renderSidebar({ setRepositories: () => Promise.reject(new Error('The settings could not be saved.')) })
  await waitFor(async () => expect((await control('All repositories')).disabled).toBe(false))
  await userEvent.click(await control('All repositories'))

  await userEvent.click(await box('a, 13 need you'))

  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The settings could not be saved.'))
  expect(boxes()).toEqual([true, true, true, true])
})

/** Opens the menu over a host whose saves wait, and unticks a and then b. */
async function untickTwoWhileSaving() {
  const saves: PromiseWithResolvers<void>[] = []
  const { set } = renderSidebar({
    setRepositories: () => {
      const save = Promise.withResolvers<void>()
      saves.push(save)
      return save.promise
    },
  })
  await waitFor(async () => expect((await control('All repositories')).disabled).toBe(false))
  await userEvent.click(await control('All repositories'))
  await userEvent.click(await box('a, 13 need you'))
  await userEvent.click(await box('b, 5 need you'))
  expect(set).toHaveBeenCalledExactlyOnceWith(['o/b', 'o/c'], false)
  return { set, saves }
}

test('a box pressed while an earlier press is being saved adds to that press', async () => {
  const { set, saves } = await untickTwoWhileSaving()

  await act(async () => saves[0].resolve())
  await waitFor(() => expect(set).toHaveBeenCalledTimes(2))
  await act(async () => saves[1].resolve())

  expect(set).toHaveBeenLastCalledWith(['o/c'], false)
  await waitFor(() => expect(boxes()).toEqual([false, false, false, true]))
})

test('when the newest of two presses cannot be saved, the earlier one is shown and the next starts from it', async () => {
  const { set, saves } = await untickTwoWhileSaving()

  await act(async () => saves[0].resolve())
  await waitFor(() => expect(set).toHaveBeenCalledTimes(2))
  await act(async () => saves[1].reject(new Error('The settings could not be saved.')))

  await waitFor(() => expect(boxes()).toEqual([false, false, true, true]))
  expect(screen.getByRole('alert').textContent).toBe('The settings could not be saved.')
  await userEvent.click(await box('c, 0 need you'))
  expect(set).toHaveBeenLastCalledWith(['o/b'], false)
})

test('a box shows its press while it is being saved, and pressing it again takes the press back', async () => {
  const saves: PromiseWithResolvers<void>[] = []
  const { set } = renderSidebar({
    setRepositories: () => {
      const save = Promise.withResolvers<void>()
      saves.push(save)
      return save.promise
    },
  })
  await waitFor(async () => expect((await control('All repositories')).disabled).toBe(false))
  await userEvent.click(await control('All repositories'))

  await userEvent.click(await box('a, 13 need you'))
  expect(boxes()).toEqual([false, false, true, true])
  await userEvent.click(await box('a, 13 need you'))
  expect(boxes()).toEqual([true, true, true, true])

  await act(async () => saves[0].resolve())
  await waitFor(() => expect(set).toHaveBeenCalledTimes(2))
  await act(async () => saves[1].resolve())

  expect(set).toHaveBeenLastCalledWith(null, false)
  await waitFor(() => expect(boxes()).toEqual([true, true, true, true]))
})

test('what waits elsewhere has a line, and "Show all" chooses all', async () => {
  const { set } = renderSidebar({
    kept: ['o/b', 'o/c'],
    answers: { 'inbox?repository=o/b&repository=o/c': () => json(inbox({ elsewhere: { needsYou: 13 } })) },
  })
  expect(await screen.findByText('13 more need you elsewhere')).toBeDefined()

  await userEvent.click(screen.getByRole('button', { name: 'Show all' }))

  expect(set).toHaveBeenCalledExactlyOnceWith(null, false)
  await waitFor(() => expect(screen.queryByText(/elsewhere/)).toBeNull())
  expect(document.activeElement).toBe(await control('All repositories'))
})

test('without anything elsewhere there is no line', async () => {
  renderSidebar({ kept: ['o/a'] })

  await screen.findByRole('link', { name: 'Merge, 4 need you' })
  expect(screen.queryByText(/elsewhere/)).toBeNull()
})

test.each([
  { kept: null, name: 'All repositories' },
  { kept: ['o/b'], name: 'Some repositories' },
])('without the covered repositories the control says "$name" and stays closed', async ({ kept, name }) => {
  renderSidebar({ kept, answers: { repositories: refused } })
  await screen.findByRole('button', { name: /^(The Factory cannot be reached|Not updated since)/ })

  expect((await control(name)).disabled).toBe(true)
})

test('a kept choice narrows nothing before the covered repositories are read, and is not rewritten', async () => {
  let answer = (_response: Response) => {}
  const pending = new Promise<Response>((resolve) => {
    answer = resolve
  })
  const { asked, set } = renderSidebar({ kept: ['o/gone', 'o/b'], answers: { repositories: () => pending } })
  await waitFor(() => expect(asked).toContain('connection'))
  expect(asked.filter((name) => name.startsWith('inbox'))).toEqual([])

  await act(async () => answer(json({ repositories: allRows })))

  await waitFor(() => expect(asked).toContain('inbox?repository=o/b'))
  expect(asked).not.toContain('inbox')
  expect(set).not.toHaveBeenCalled()
})

test('a count is shown and is part of its link name, and an entry without one has only its name', async () => {
  renderSidebar({ answers: { inbox: () => json(inbox({ items: [...merges(4), { type: 'pr_to_settle' }] })) } })

  expect((await screen.findByRole('link', { name: 'Merge, 4 need you' })).textContent).toBe('Merge4')
  expect(screen.getByRole('link', { name: 'Pull requests, 1 needs you' })).toBeDefined()
  expect(screen.getByRole('link', { name: 'Backlog' }).textContent).toBe('Backlog')
})

test('a new choice shows no old count while it is read, its own from earlier neither', async () => {
  const { answers } = renderSidebar({ answers: { 'inbox?repository=o/b&repository=o/c': never } })
  await screen.findByRole('link', { name: 'Merge, 4 need you' })
  await waitFor(async () => expect((await control('All repositories')).disabled).toBe(false))
  await userEvent.click(await control('All repositories'))

  await userEvent.click(await box('a, 13 need you'))
  await screen.findByRole('button', { name: '2 of 3 repositories' })
  expect(screen.queryByRole('link', { name: /need/ })).toBeNull()

  // The timers of the store drop the first answer.
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
  answers.inbox = never
  await userEvent.click(await box('a, 13 need you'))
  await screen.findByRole('button', { name: 'All repositories' })
  expect(screen.queryByRole('link', { name: /need/ })).toBeNull()
})

const github = (readAt: string, reachable = true) => () => json(inbox({ github: { readAt, reachable } }))

test.each<{ name: string; answers?: Record<string, Answer>; text: string }>([
  { name: 'today', text: 'Up to date, 09:26' },
  {
    name: 'on another day',
    answers: { inbox: github(new Date(2026, 0, 5, 9, 26).toISOString()) },
    text: 'Up to date, 5 Jan 09:26',
  },
  {
    name: 'without an answer from GitHub',
    answers: { inbox: github(today(), false) },
    text: 'GitHub is not answering, as of 09:26',
  },
  { name: 'before the first answer', answers: { inbox: never }, text: 'Reading…' },
  {
    name: 'after a failed first read',
    answers: { inbox: refused },
    text: 'The Factory cannot be reached. Try again',
  },
])('the foot read $name says "$text"', async ({ answers, text }) => {
  renderSidebar({ answers })

  expect(await screen.findByRole('button', { name: text })).toBeDefined()
})

test('the first line of the foot reads everything again, and says when that fails', async () => {
  const { asked, answers } = renderSidebar()
  const read = await screen.findByRole('button', { name: 'Up to date, 09:26' })
  await screen.findByText('Acting on GitHub as someone')
  asked.length = 0
  answers.inbox = refused

  await userEvent.click(read)

  expect(await screen.findByRole('button', { name: 'Not updated since 09:26' })).toBeDefined()
  expect(asked.toSorted()).toEqual(['connection', 'inbox', 'repositories'])
  expect(screen.getByRole('link', { name: 'Merge, 4 need you' })).toBeDefined()
})

test('the foot recovers from a failed first read', async () => {
  const { answers } = renderSidebar({ kept: ['o/b'], answers: { repositories: refused } })
  const again = await screen.findByRole('button', { name: 'The Factory cannot be reached. Try again' })
  answers.repositories = () => json({ repositories: allRows })

  await userEvent.click(again)

  expect(await screen.findByRole('button', { name: 'Up to date, 09:26' })).toBeDefined()
})

const notUsed = 'GitHub, Claude and the Factory are not used'
const expired = 'The GitHub connection has expired. Open Settings'
const notConnected = 'GitHub is not connected. Open Settings'

test.each<{ mockData: boolean; name: string; connection: Answer; text?: string }>([
  { mockData: false, name: 'connected', connection: () => json(connected), text: 'Acting on GitHub as someone' },
  { mockData: true, name: 'connected', connection: () => json(connected), text: notUsed },
  { mockData: false, name: 'expired', connection: () => json({ ...connected, status: 'expired' }), text: expired },
  { mockData: true, name: 'expired', connection: () => json({ ...connected, status: 'expired' }), text: expired },
  { mockData: false, name: 'missing', connection: () => json({ status: 'not_connected' }), text: notConnected },
  { mockData: true, name: 'missing', connection: () => json({ status: 'not_connected' }), text: notConnected },
  { mockData: false, name: 'not read yet', connection: never },
  { mockData: true, name: 'not read yet', connection: never, text: notUsed },
  { mockData: false, name: 'unreadable', connection: refused },
  { mockData: true, name: 'unreadable', connection: refused, text: notUsed },
])('with mock data $mockData and a connection $name, the second line is $text', async ({ mockData, connection, text }) => {
  renderSidebar({ mockData, answers: { connection } })
  const first = await screen.findByRole('button', { name: /09:26$/ })

  await waitFor(() => expect(first.parentElement?.querySelector('p')?.textContent).toBe(text))
  if (text?.endsWith('Open Settings')) {
    expect(screen.getByRole('link', { name: 'Open Settings' }).getAttribute('href')).toBe('/settings')
  }
})
