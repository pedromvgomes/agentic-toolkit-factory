import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { expect, test, vi } from 'vitest'
import { ApiProvider } from '../../api/provider.tsx'
import { useInbox } from '../../api/queries.ts'
import { browserHost, type HostState } from '../../host/index.ts'
import { AppWindow } from '../../window/app-window.tsx'
import { shownTime } from '../../window/shown-time.ts'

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

const crate = (state: string, number: number, title = `Work ${number}`) => ({
  state,
  repository: 'o/a',
  title,
  issue: { repository: 'o/a', number, url: `https://github.com/o/a/issues/${number}` },
})
const station = (name: string, crates: object[] = [], count = crates.length) => ({ station: name, count, crates })
const summary = () => ({
  github: { readAt, reachable: true },
  backlogItems: { queued: 0 },
  deferredFindings: { red: 0, amber: 0, green: 0 },
  stations: [
    station('new_work'),
    station('detailing', [crate('waiting', 1), crate('idle', 2)]),
    station('backlog'),
    station('build', [crate('running', 3), crate('stopped', 4)], 1),
    station('review', [crate('running', 5)]),
    station('merge', [crate('ready', 6)]),
  ],
})
const dispatch = {
  slots: { total: 3, free: 1 },
  harnesses: [
    { harness: 'claude', label: 'Claude', leases: { held: 2, total: 3 } },
    { harness: 'codex', label: 'Codex', leases: { held: 0, total: 1 } },
  ],
}
const execution = (id: string, repository: string, rest: object = {}) => ({
  id,
  repository,
  title: `Execution ${id}`,
  status: 'running',
  ...rest,
})
const executions = (...list: object[]) => () => json({ executions: list })

type Answer = () => Response | Promise<Response>

interface Setup {
  kept?: string[] | null
  /** By the end of the address, with or without its query: `inbox`, `inbox?…` or `repositories`. */
  answers?: Record<string, Answer>
  /** Shown before the window. */
  beside?: ReactNode
}

function Address() {
  return <output aria-label="Address">{useLocation().pathname}</output>
}

/** The window on the floor, over a daemon that gives these answers. */
function renderFloor({ kept = null, answers = {}, beside }: Setup = {}) {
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
    summary: () => json(summary()),
    executions: executions(),
    dispatch: () => json(dispatch),
    'pull-requests': () => json({ github: { readAt, reachable: true }, total: 5, pullRequests: [] }),
    ...answers,
  }
  const asked: string[] = []
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const { url } = new Request(input, init)
    const name = decodeURIComponent(url.slice(url.lastIndexOf('/api/v1/') + 8))
    asked.push(name)
    return (all[name] ?? all[name.split('?')[0]] ?? all.inbox)()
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
        {beside}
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
const rows = () => within(main().getByRole('region', { name: /^Needs you/ })).getAllByRole('listitem')
const titles = () => rows().map((row) => row.querySelector('.floor-title')?.textContent)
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

  const [first, second] = rows()
  expect(first.textContent).toContain('PR to settle')
  expect(first.textContent).toContain('a#3, build failed, waited 12 min, holds up 1 item')
  expect(second.textContent).toContain('a, all green, waited 12 min, holds up 3 items')
  expect(within(second).queryByRole('button', { name: /#/ })).toBeNull()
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

  await userEvent.click(main().getByRole('button', { name: 'a#1' }))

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

test('when the first "Oldest first" read fails, "Most blocking first" leads back to the list', async () => {
  renderFloor({ answers: { 'inbox?order=oldest': refused } })
  await heading('2 things need you')
  await userEvent.click(main().getByRole('radio', { name: 'Oldest first' }))

  const back = await main().findByRole('button', { name: 'Most blocking first' })
  expect(document.activeElement).toBe(main().getByRole('button', { name: 'New work' }))

  await userEvent.click(back)

  expect(document.activeElement).toBe(main().getByRole('button', { name: 'New work' }))
  await waitFor(() => expect(titles()).toEqual(['Thing 1', 'Thing 2']))
  expect(main().queryByRole('alert')).toBeNull()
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

test('only N with ⌘ alone is taken from the window', async () => {
  renderFloor()
  await heading('2 things need you')

  // fireEvent answers false when the event's default action was prevented.
  expect(fireEvent.keyDown(window, { key: 'Meta', metaKey: true })).toBe(true)
  expect(fireEvent.keyDown(window, { key: 'm', metaKey: true })).toBe(true)
  expect(address()).toBe('/floor')
  expect(fireEvent.keyDown(window, { key: 'n', metaKey: true })).toBe(false)
  expect(address()).toBe('/new-work')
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

test('"Show all" is saved after the boxes pressed before it, so all repositories stay chosen', async () => {
  const three = ['o/a', 'o/b', 'o/c'].map((repository) => ({ repository, covered: true, needsYou: 0 }))
  const { host } = renderFloor({
    kept: ['o/b'],
    answers: {
      repositories: () => json({ repositories: three }),
      'inbox?repository=o/b': narrowedInbox([{ repository: 'o/a', needsYou: 13 }]),
    },
  })
  const saves: PromiseWithResolvers<void>[] = []
  const keep = host.setRepositories.getMockImplementation()!
  host.setRepositories.mockImplementation(async (names, mockData) => {
    const save = Promise.withResolvers<void>()
    saves.push(save)
    await save.promise
    await keep(names, mockData)
  })
  await heading('1 thing needs you here')
  await userEvent.click(screen.getByRole('button', { name: 'b' }))
  await userEvent.click(await screen.findByRole('checkbox', { name: 'a, 0 need you' }))
  await userEvent.click(screen.getByRole('checkbox', { name: 'b, 0 need you' }))

  await userEvent.click(main().getByRole('button', { name: 'Show all' }))

  for (const sent of [1, 2, 3]) {
    await waitFor(() => expect(host.setRepositories).toHaveBeenCalledTimes(sent))
    await act(async () => saves[sent - 1].resolve())
  }
  expect(host.setRepositories).toHaveBeenLastCalledWith(null, false)
  expect(await heading('2 things need you')).toBeDefined()
  await userEvent.click(screen.getByRole('button', { name: 'All repositories' }))
  const boxes = await screen.findAllByRole<HTMLInputElement>('checkbox')
  expect(boxes.map(({ checked }) => checked)).toEqual([true, true, true, true])
})

test('what waits in several repositories elsewhere is counted by repositories', async () => {
  const waiting = [
    { repository: 'o/a', needsYou: 12 },
    { repository: 'o/c', needsYou: 1 },
  ]
  renderFloor({ kept: ['o/b'], answers: { 'inbox?repository=o/b': narrowedInbox(waiting) } })

  expect(await screen.findByText('13 more need you in 2 repositories')).toBeDefined()
})

test('a repository where nothing waits is not counted among those elsewhere', async () => {
  const rows = [
    { repository: 'o/a', needsYou: 13 },
    { repository: 'o/c', needsYou: 0 },
  ]
  renderFloor({ kept: ['o/b'], answers: { 'inbox?repository=o/b': narrowedInbox(rows) } })

  expect(await screen.findByText('13 more need you in a')).toBeDefined()
})

test('until the inbox answers the heading is "Floor" and the list says it is reading', async () => {
  renderFloor({ answers: { inbox: never } })

  expect(await heading('Floor')).toBeDefined()
  expect(main().getByText('Reading…')).toBeDefined()
  expect(main().queryByRole('region', { name: /^Needs you/ })).toBeNull()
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

  expect(document.activeElement).toBe(main().getByRole('button', { name: 'New work' }))
  await waitFor(() => expect(titles()).toEqual(['Thing 1', 'Thing 2']))
})

const group = (name: string) => main().findByRole('group', { name })
const panel = () => within(main().getByRole('complementary'))
const cratesOf = (element: HTMLElement) =>
  within(element)
    .queryAllByRole('img')
    .map((box) => box.getAttribute('aria-label'))

test('six stations show their counts, and their crates by state', async () => {
  renderFloor()

  const build = await group('Build')
  await waitFor(() => expect(cratesOf(build)).toEqual(['Work 3, running', 'Free slot', 'Work 4, stopped']))
  expect(build.querySelector('.floor-station-count')?.textContent).toBe('1')
  expect(main().getAllByRole('group', { name: /^(New work|Detailing|Backlog|Build|Review|Merge)$/ })).toHaveLength(6)
  expect(cratesOf(await group('Detailing'))).toEqual(['Work 1, waiting', 'Work 2, idle'])
  expect((await group('Detailing')).querySelector('.floor-crate-waiting')?.textContent).toBe('!')
})

test('free slots stand before what has stopped when nothing runs', async () => {
  const stations = [station('build', [crate('stopped', 4)], 0)]
  renderFloor({ answers: { summary: () => json({ ...summary(), stations }) } })

  const build = await group('Build')
  await waitFor(() => expect(cratesOf(build)).toEqual(['Free slot', 'Work 4, stopped']))
})

test('the captions are written from the inbox, the summary, dispatch and what was merged', async () => {
  const { asked } = renderFloor({ answers: { inbox: () => json(inbox({ items: [] })) } })

  await waitFor(async () => expect((await group('Merge')).textContent).toContain('5 merged today'))
  await waitFor(async () => expect((await group('Build')).textContent).toContain('Running, 1 slot free'))
  expect((await group('Build')).textContent).toContain('1 item stopped')
  expect(asked.find((name) => name.startsWith('pull-requests'))).toMatch(/^pull-requests\?state=merged&since=\d{4}-/)
})

test('a running entry shows its tasks, links its item and opens Executions', async () => {
  const running = execution('one', 'o/a', {
    item: { repository: 'o/a', number: 7, url: 'https://github.com/o/a/issues/7' },
    progress: { tasks: { done: 2, total: 5 }, summary: 'Task 3 of 5' },
  })
  const { host, asked } = renderFloor({ answers: { executions: executions(running, execution('two', 'o/b')) } })
  await waitFor(() => expect(panel().getAllByRole('listitem')).toHaveLength(2))
  const [first, second] = panel().getAllByRole('listitem')

  expect(asked).toContain('executions?status=running')
  expect(within(first).getByRole('img', { name: '2 of 5 tasks done' }).children).toHaveLength(5)
  expect(first.querySelectorAll('.floor-task-done')).toHaveLength(2)
  expect(first.textContent).toContain('Task 3 of 5')
  expect(second.textContent).toBe('Execution twob')
  expect(panel().getByText('1 slot free. Claude holds 2 of 3 leases, Codex 0 of 1.')).toBeDefined()

  await userEvent.click(within(first).getByRole('button', { name: 'a#7' }))
  expect(host.openGitHub).toHaveBeenCalledExactlyOnceWith('https://github.com/o/a/issues/7')
  expect(address()).toBe('/floor')
  await userEvent.click(within(first).getByRole('link', { name: 'Execution one' }))
  expect(address()).toBe('/executions')
})

test('a narrowed floor says what runs elsewhere, with the capacity of all repositories', async () => {
  renderFloor({
    kept: ['o/b'],
    answers: {
      'executions?repository=o/b&status=running': executions(),
      'executions?status=running': executions(execution('one', 'o/a'), execution('two', 'o/a')),
    },
  })

  expect(await screen.findByText('Nothing runs in the repositories you are looking at.')).toBeDefined()
  expect(await panel().findByRole('heading', { name: 'Capacity, all repositories' })).toBeDefined()
  await waitFor(() =>
    expect(panel().getByText(/slot free/).textContent).toBe(
      '2 items run in a. 1 slot free. Claude holds 2 of 3 leases, Codex 0 of 1.',
    ),
  )
})

test('without a harness the capacity is the slots alone', async () => {
  renderFloor({ answers: { dispatch: () => json({ ...dispatch, harnesses: [] }) } })

  expect((await panel().findByText(/slot free/)).textContent).toBe('1 slot free.')
})

test('a narrowed floor reads again what runs elsewhere', async () => {
  const { answers } = renderFloor({
    kept: ['o/b'],
    answers: {
      'executions?repository=o/b&status=running': executions(),
      'executions?status=running': executions(execution('one', 'o/a')),
    },
  })
  expect(await panel().findByText(/^1 item runs in a\./)).toBeDefined()
  answers['executions?status=running'] = executions(execution('one', 'o/a'), execution('two', 'o/a'))

  act(() => void window.dispatchEvent(new Event('focus')))

  expect(await panel().findByText(/^2 items run in a\./)).toBeDefined()
})

test('a section whose read fails says so, and the captions that need it are left out', async () => {
  renderFloor({ answers: { dispatch: refused, executions: refused } })

  await waitFor(() => expect(panel().getAllByRole('alert')).toHaveLength(2))
  const build = await group('Build')
  expect(build.textContent).toContain('1 item stopped')
  expect(build.textContent).not.toContain('slot')
  expect(await heading('2 things need you')).toBeDefined()
})

test('a failed read of the summary says so where the stations stand', async () => {
  renderFloor({ answers: { summary: refused } })
  await heading('2 things need you')

  expect((await main().findByRole('alert')).textContent).toBe('The Factory answered with an error (500).')
  expect(main().queryByRole('group', { name: 'Build' })).toBeNull()
})

test('a read that fails after one that answered says so, and what was read stays', async () => {
  const { answers } = renderFloor({ answers: { executions: executions(execution('one', 'o/a')) } })
  await waitFor(() => expect(panel().getByText(/slot free/)).toBeDefined())
  await waitFor(() => expect(panel().getAllByRole('listitem')).toHaveLength(1))
  const build = await group('Build')
  answers.inbox = answers.summary = answers.executions = answers.dispatch = refused

  act(() => void window.dispatchEvent(new Event('focus')))

  await waitFor(() =>
    expect(
      main()
        .getAllByRole('alert')
        .map((alert) => alert.textContent)
        .filter(Boolean),
    ).toEqual(Array(4).fill('The Factory answered with an error (500).')),
  )
  expect(build.isConnected).toBe(true)
  expect(panel().getAllByRole('listitem')).toHaveLength(1)
  expect(panel().getByText(/slot free/)).toBeDefined()
  expect(titles()).toEqual(['Thing 1', 'Thing 2'])
  expect(await heading('2 things need you')).toBeDefined()
  expect(main().getByRole('radio', { name: 'Oldest first' })).toBeDefined()
})

test('when only the "Oldest first" read fails after it answered, the list says so and stays', async () => {
  const { answers } = renderFloor({
    answers: { 'inbox?order=oldest': () => json(inbox({ items: [item(2), item(1)] })) },
  })
  await heading('2 things need you')
  await userEvent.click(main().getByRole('radio', { name: 'Oldest first' }))
  await waitFor(() => expect(titles()).toEqual(['Thing 2', 'Thing 1']))
  answers['inbox?order=oldest'] = refused

  act(() => void window.dispatchEvent(new Event('focus')))

  await waitFor(() =>
    expect(
      main()
        .getAllByRole('alert')
        .map((alert) => alert.textContent)
        .filter(Boolean),
    ).toEqual(['The Factory answered with an error (500).']),
  )
  expect(titles()).toEqual(['Thing 2', 'Thing 1'])
})

const offlineInbox = (body: object = {}) => () => json(inbox({ github: { readAt, reachable: false }, ...body }))

test('while GitHub is away the floor stays readable, and nothing on a row can be pressed', async () => {
  const { asked, answers } = renderFloor({ answers: { inbox: offlineInbox({ items: items(9) }) } })
  const at = shownTime(new Date(readAt), new Date())
  await heading(`9 things needed you at ${at}`)

  expect(main().getByRole('alert').textContent).toContain(
    `GitHub is not answering. This is the floor as it was at ${at}.`,
  )
  const top = main().getByRole<HTMLButtonElement>('button', { name: 'Merge, Thing 1' })
  expect(top.disabled).toBe(true)
  expect(top.classList.contains('factory-button-orange')).toBe(false)
  expect(main().getByRole<HTMLInputElement>('radio', { name: 'Oldest first' }).disabled).toBe(false)
  expect(panel().getByText('Runs go on inside the Factory while GitHub is away. Their pushes wait.')).toBeDefined()
  expect(panel().queryByRole('heading', { name: /^Capacity/ })).toBeNull()

  // A disabled button takes no focus, so the row does.
  await userEvent.click(main().getByRole('button', { name: 'Show the other 1' }))
  expect(document.activeElement).toBe(rows()[8])

  const again = main().getByRole('button', { name: 'Try again' })
  const read = asked.length
  answers.inbox = offlineInbox({ items: items(3) })
  await userEvent.click(again)
  await heading(`3 things needed you at ${at}`)
  expect(asked.length).toBeGreaterThan(read)
  expect(document.activeElement).toBe(again)

  answers.inbox = () => json(inbox())
  await userEvent.click(again)

  await heading('2 things need you')
  expect(document.activeElement).toBe(main().getByRole('button', { name: 'New work' }))
  expect(main().queryByRole('alert')).toBeNull()
  expect(main().getByRole<HTMLButtonElement>('button', { name: 'Merge, Thing 1' }).disabled).toBe(false)
})

const quiet = (deferredFindings: object) => () =>
  json({
    ...summary(),
    deferredFindings,
    stations: [
      station('build', [crate('running', 1), crate('stopped', 2), crate('stopped', 4)]),
      station('review', [crate('running', 3)]),
    ],
  })

test('when the banner goes after its focused button was blurred with the window, the focus is not lost', async () => {
  const { answers } = renderFloor({ answers: { inbox: offlineInbox() } })
  const again = await main().findByRole('button', { name: 'Try again' })
  again.focus()
  // A window that loses the focus blurs the button, which stays the active element.
  fireEvent.focusOut(again)
  answers.inbox = () => json(inbox())

  act(() => void window.dispatchEvent(new Event('focus')))

  await heading('2 things need you')
  expect(document.activeElement).toBe(main().getByRole('button', { name: 'New work' }))
})

test('when the banner goes after the focus was clicked away, the focus is not pulled back', async () => {
  const { answers } = renderFloor({ answers: { inbox: offlineInbox() } })
  await userEvent.click(await main().findByRole('button', { name: 'Try again' }))
  await userEvent.click(screen.getByRole('heading', { level: 1 }))
  expect(document.activeElement).toBe(document.body)
  answers.inbox = () => json(inbox())

  act(() => void window.dispatchEvent(new Event('focus')))

  await heading('2 things need you')
  expect(document.activeElement).toBe(document.body)
})

/** A part of the window that takes the focus in the same update in which GitHub answers again. */
function TakesFocus() {
  const reachable = useInbox().data?.github.reachable
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (reachable) input.current?.focus()
  }, [reachable])
  return <input aria-label="Takes focus" ref={input} />
}

test('when the focus moves out of the floor as the banner goes, a later update does not pull it back', async () => {
  const { answers } = renderFloor({ answers: { inbox: offlineInbox() }, beside: <TakesFocus /> })
  const again = await main().findByRole('button', { name: 'Try again' })
  again.focus()
  answers.inbox = () => json(inbox())
  act(() => void window.dispatchEvent(new Event('focus')))
  await heading('2 things need you')
  const input = screen.getByRole('textbox', { name: 'Takes focus' })
  expect(document.activeElement).toBe(input)

  input.blur()
  answers.inbox = () => json(inbox({ items: items(3) }))
  act(() => void window.dispatchEvent(new Event('focus')))

  await heading('3 things need you')
  expect(document.activeElement).toBe(document.body)
})

test('with nothing waiting the list gives way to how the line goes, and what there is to do', async () => {
  renderFloor({
    answers: {
      inbox: () => json(inbox({ items: [] })),
      summary: quiet({ red: 3, amber: 7, green: 1 }),
    },
  })
  await heading('Nothing needs you')

  const nothing = await main().findByRole('region', { name: 'The line is running without you' })
  await waitFor(() =>
    expect(nothing.querySelector('p')?.textContent).toBe(
      '1 item is being built and 1 pull request is in review. Start something new, or take on one of the 11 findings that reviews put aside.',
    ),
  )
  expect(main().queryByRole('region', { name: /^Needs you/ })).toBeNull()

  await userEvent.click(within(nothing).getByRole('button', { name: 'Look at deferred findings' }))
  expect(address()).toBe('/deferred-findings')
})

test('with nothing waiting and no summary, no figure is given, and "New work" still opens', async () => {
  renderFloor({ answers: { inbox: () => json(inbox({ items: [] })), summary: refused } })

  const nothing = await main().findByRole('region', { name: 'The line is running without you' })
  expect(nothing.querySelector('p')?.textContent).toBe('Start something new.')

  await userEvent.click(within(nothing).getByRole('button', { name: 'New work' }))
  expect(address()).toBe('/new-work')
})

test('a station filters the list to what waits there, until it is pressed again', async () => {
  const waiting = [item(1), item(2, { type: 'item_to_queue', title: 'To queue' })]
  renderFloor({ answers: { inbox: () => json(inbox({ items: waiting })) } })
  const station = (name: string) => main().findByRole('button', { name: `Filter by ${name}` })

  await userEvent.click(await station('Backlog'))
  expect(await station('Backlog')).toHaveProperty('ariaPressed', 'true')
  expect(main().getByRole('region', { name: /^Needs you in Backlog/ })).toBeTruthy()
  expect(titles()).toEqual(['To queue'])

  await userEvent.click(await station('Backlog'))
  expect(titles()).toHaveLength(2)

  await userEvent.click(await station('Review'))
  expect(main().getByText('Nothing in Review needs you.')).toBeTruthy()

  await userEvent.click(main().getByRole('button', { name: 'Show every station' }))
  expect(titles()).toHaveLength(2)
  expect(document.activeElement).toBe(await station('Review'))
})

test('with nothing waiting, a picked station says so, and "Show every station" goes back', async () => {
  renderFloor({ answers: { inbox: () => json(inbox({ items: [] })) } })
  const review = () => main().findByRole('button', { name: 'Filter by Review' })
  const nothing = { name: 'The line is running without you' }

  await main().findByRole('region', nothing)
  await userEvent.click(await review())
  expect(main().getByText('Nothing in Review needs you.')).toBeTruthy()
  expect(main().queryByRole('region', nothing)).toBeNull()

  await userEvent.click(main().getByRole('button', { name: 'Show every station' }))
  expect(main().getByRole('region', nothing)).toBeTruthy()
  expect(document.activeElement).toBe(await review())
})
