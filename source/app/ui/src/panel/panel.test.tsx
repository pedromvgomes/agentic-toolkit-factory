import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { browserHost, type Host, type HostState } from '../host/index.ts'
import { hiddenEvent, Panel, shownEvent } from './panel.tsx'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const issue = (number: number) => ({ repository: 'o/a', number, url: `https://github.com/o/a/issues/${number}` })
const item = (id: number, type: string, since: string, more: object = {}) => ({
  id: String(id),
  type,
  typeLabel: type,
  state: 'waiting',
  repository: 'o/a',
  issue: issue(id),
  title: `Item ${id}`,
  reason: 'session is waiting',
  since,
  holdsUpItems: 0,
  actions: [{ kind: 'answer', label: 'Answer', confirm: true }],
  ...more,
})
const execution = (id: number, more: object = {}) => ({
  id: String(id),
  action: 'implement',
  repository: 'o/a',
  title: `Work ${id}`,
  item: issue(id),
  status: 'running',
  startedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  ...more,
})

let answers: Record<string, unknown>
let asked: string[]
/** What was sent to change something: the method, the path and the body. */
let sent: [string, string, unknown][]
/** What answers the next changes, and a success where it is not set. */
let reply: () => Response | Promise<Response>

beforeEach(() => {
  asked = []
  sent = []
  reply = () => json({})
  answers = {
    inbox: {
      github: { readAt: new Date().toISOString(), reachable: true },
      items: [
        item(1, 'item_to_queue', '2026-12-13T00:00:00Z'),
        item(2, 'unheard_of', '2026-12-14T00:00:00Z', { headline: 'The newest' }),
      ],
    },
    running: { executions: [execution(7, { progress: { summary: 'Reading', tasks: { done: 2, total: 5 } } })] },
    queued: {
      executions: [
        execution(9, { queue: { position: 2 } }),
        execution(8, { queue: { position: 1, heldBy: { kind: 'no_lease', harness: 'codex' } } }),
      ],
    },
    dispatch: {
      slots: { total: 3, free: 2 },
      pause: { by: 'person', reason: 'Paused by you', since: '2026-12-14T00:00:00Z' },
      harnesses: [{ harness: 'codex', label: 'Codex', leases: { held: 1, total: 1 } }],
    },
    repositories: { repositories: [{ repository: 'o/a', covered: true, needsYou: 2 }] },
    'github/connection': { status: 'connected', unavailable: [] },
  }
  vi.stubGlobal('fetch', async (input: Request | string | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    const path = url.pathname.replace('/api/v1/', '')
    if (request.method !== 'GET') {
      const body = await request.text()
      sent.push([request.method, path, body ? JSON.parse(body) : undefined])
      return reply()
    }
    asked.push(path + url.search)
    const answer = answers[path === 'executions' ? (url.searchParams.get('status') as string) : path]
    // An answer given as a `Response` is sent as it stands, with its status.
    return answer instanceof Response ? answer.clone() : json(answer)
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  delete window.factoryPanelShown
})

/** The panel over a host on mock data, but for what `state` says. */
function renderPanel(state: Partial<HostState> = {}, more: Partial<Host> = {}, inShell = false) {
  const kept: Partial<HostState> = { mockData: true, repositories: ['o/other'], ...state }
  const host: Host = {
    ...browserHost(),
    readState: async () => ({ ...(await browserHost().readState()), ...kept }),
    connection: async () => ({ address: 'http://127.0.0.1:5000' }),
    openScreen: vi.fn(async () => {}),
    hidePanel: vi.fn(async () => {}),
    openGitHub: vi.fn(async () => false),
    ...more,
  }
  render(<Panel host={host} inShell={inShell} />)
  return { host, kept }
}

/** What the shell runs in the page when it shows the panel, or closes it. */
const tellPage = (shown: boolean) =>
  act(async () => {
    window.factoryPanelShown = shown
    window.dispatchEvent(new Event(shown ? shownEvent : hiddenEvent))
  })

const heading = (name: string) => screen.findByRole('heading', { level: 1, name })

test('the inbox of every repository is listed newest first, and a known type has a button to its screen', async () => {
  const { host } = renderPanel()

  await heading('2 things need you')
  expect(await screen.findByText('In 1 repository')).toBeDefined()
  expect(screen.getByText('Mock data')).toBeDefined()
  expect(asked).toContain('inbox')
  const rows = within(screen.getByRole('tabpanel')).getAllByRole('listitem')
  expect(rows.map((row) => row.querySelector('.panel-name')?.textContent)).toEqual(['The newest', 'Item 1'])
  expect(within(rows[0]).queryByRole('button', { name: /: / })).toBeNull()

  // The action asks for a confirmation, and the button only opens the window all the same.
  await userEvent.click(within(rows[1]).getByRole('button', { name: 'Answer: Item 1' }))
  expect(host.openScreen).toHaveBeenCalledWith('/backlog')
})

test('the head and the foot open the window', async () => {
  const { host } = renderPanel()
  await heading('2 things need you')

  await userEvent.click(screen.getByRole('button', { name: 'Open Factory' }))
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))

  expect(vi.mocked(host.openScreen).mock.calls).toEqual([[undefined], ['/settings']])
})

test('a link to GitHub that is not opened says so', async () => {
  const { host } = renderPanel()

  const reference = await screen.findByRole('button', { name: 'o/a#1' })
  expect(reference.getAttribute('href')).toBeNull()
  await userEvent.click(reference)

  expect(host.openGitHub).toHaveBeenCalledWith('https://github.com/o/a/issues/1')
  expect((await screen.findAllByText('On mock data, GitHub is not opened.')).length).toBeGreaterThan(0)
})

test('Production lists what runs, the free slots, the pause and what is next with why it waits', async () => {
  renderPanel()
  await heading('2 things need you')
  const slots = await screen.findByRole('list', { name: 'Slots' })
  expect(within(slots).getAllByRole('listitem').map((card) => card.textContent)).toEqual([
    '#7 Work 72/5 tasks · 5 min',
    'Free2 queued',
    'Free2 queued',
  ])

  await userEvent.click(screen.getByRole('tab', { name: 'Production' }))

  const body = screen.getByRole('tabpanel')
  expect(within(body).getByRole('heading', { name: 'Running · 1 of 3' })).toBeDefined()
  expect(within(body).getByRole('progressbar', { name: 'Progress of Work 7' }).getAttribute('aria-valuenow')).toBe('2')
  expect(within(body).getByText('2 slots free')).toBeDefined()
  expect(within(body).getByText('Paused by you')).toBeDefined()
  expect([...body.querySelectorAll('ol li')].map((row) => row.textContent)).toEqual([
    'Work 8Queued · waits for a Codex lease',
    'Work 9Queued · nothing holds it',
  ])
})

test('a hold of a kind the app does not know is shown as it is', async () => {
  answers.queued = { executions: [execution(8, { queue: { position: 1, heldBy: { kind: 'new_kind' } } })] }
  renderPanel()
  await heading('2 things need you')

  await userEvent.click(screen.getByRole('tab', { name: 'Production' }))

  const body = screen.getByRole('tabpanel')
  await expect
    .poll(() => [...body.querySelectorAll('ol li')].map((row) => row.textContent))
    .toEqual(['Work 8Queued · waits: new_kind'])
})

test('more running than slots shows them all and no free card', async () => {
  answers.dispatch = { slots: { total: 1, free: 0 }, harnesses: [] }
  answers.running = { executions: [execution(1), execution(2)] }
  renderPanel()

  const slots = await screen.findByRole('list', { name: 'Slots' })

  expect(within(slots).getAllByRole('listitem')).toHaveLength(2)
  expect(within(slots).queryByText('Free')).toBeNull()
})

test('each showing reads the state and the answers again', async () => {
  const { kept } = renderPanel()
  await heading('2 things need you')
  answers.inbox = { github: { readAt: new Date().toISOString(), reachable: true }, items: [] }

  await act(async () => void window.dispatchEvent(new Event(shownEvent)))
  await heading('Nothing needs you')

  kept.mockData = false
  kept.signedIn = false
  await act(async () => void window.dispatchEvent(new Event(shownEvent)))
  expect(await screen.findByText('You are not signed in.')).toBeDefined()
})

test.each(['running', 'queued', 'dispatch'])('a failed later read of %s stops the foot saying up to date', async (read) => {
  renderPanel()
  expect(await screen.findByText(/^Up to date, /)).toBeDefined()
  answers[read] = json({}, 500)

  await act(async () => void window.dispatchEvent(new Event(shownEvent)))

  expect(await screen.findByText(/^Not updated since /)).toBeDefined()
})

test('a closed panel holds nothing, and the next showing draws nothing before the state is read', async () => {
  let pending = false
  renderPanel(
    {},
    {
      readState: () =>
        pending ? new Promise<HostState>(() => {}) : browserHost().readState().then((state) => ({ ...state, mockData: true })),
    },
  )
  expect(await screen.findByText('Item 1')).toBeDefined()

  await act(async () => void window.dispatchEvent(new Event(hiddenEvent)))
  expect(document.body.textContent).toBe('')

  pending = true
  await act(async () => void window.dispatchEvent(new Event(shownEvent)))
  expect(screen.queryByText('Item 1')).toBeNull()
})

test('in the shell, a panel never shown asks for nothing and is empty, and showing it fills it', async () => {
  const readState = vi.fn(async () => ({ ...(await browserHost().readState()), mockData: true }))
  renderPanel({}, { readState }, true)
  await act(async () => {})
  expect(readState).not.toHaveBeenCalled()
  expect(asked).toEqual([])
  expect(document.body.textContent).toBe('')

  await tellPage(true)

  await heading('2 things need you')
})

test('in the shell, a page that mounts after the panel was shown reads at once', async () => {
  window.factoryPanelShown = true
  renderPanel({}, {}, true)

  await heading('2 things need you')
})

test('a state still being read when the panel closes is dropped', async () => {
  const state = { ...(await browserHost().readState()), mockData: true }
  const read = Promise.withResolvers<HostState>()
  window.factoryPanelShown = true
  renderPanel({}, { readState: () => read.promise }, true)

  await tellPage(false)
  await act(async () => read.resolve(state))

  expect(document.body.textContent).toBe('')
  expect(asked).toEqual([])
})

test('an older read that answers after a newer one is dropped', async () => {
  const state = { ...(await browserHost().readState()), mockData: false }
  const older = Promise.withResolvers<HostState>()
  const readState = vi
    .fn<Host['readState']>()
    .mockReturnValueOnce(older.promise)
    .mockResolvedValue({ ...state, signedIn: false })
  renderPanel({}, { readState })
  await tellPage(true)

  await act(async () => older.reject(new Error('The Factory cannot be reached.')))

  expect(screen.getByRole('status').textContent).toBe('You are not signed in.')
})

test('a read that succeeds after a failed one takes the failure away', async () => {
  const readState = vi
    .fn(async () => ({ ...(await browserHost().readState()), mockData: true }))
    .mockRejectedValueOnce(new Error('The Factory cannot be reached.'))
  renderPanel({}, { readState })
  expect(await screen.findByText('The Factory cannot be reached.')).toBeDefined()

  await tellPage(true)

  await heading('2 things need you')
})

test('a closed panel holds no failure, and the next showing draws none before the state is read', async () => {
  const readState = vi
    .fn<Host['readState']>()
    .mockRejectedValueOnce(new Error('The Factory cannot be reached.'))
    .mockReturnValue(new Promise<HostState>(() => {}))
  renderPanel({}, { readState })
  expect(await screen.findByText('The Factory cannot be reached.')).toBeDefined()

  await tellPage(false)
  await tellPage(true)

  expect(document.body.textContent).toBe('')
})

test('signed out, it offers to open Factory and nothing else', async () => {
  renderPanel({ mockData: false, signedIn: false })

  expect(await screen.findByText('You are not signed in.')).toBeDefined()
  expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Open Factory'])
  expect(asked).toEqual([])
})

test.each([
  ['a state that cannot be read', { readState: () => Promise.reject(new Error('The Factory cannot be reached.')) }],
  ['no daemon', { connection: async () => null }],
])('with %s it says so and offers to open Factory only', async (_, host) => {
  renderPanel({}, host)

  expect(await screen.findByText('The Factory cannot be reached.')).toBeDefined()
  expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Open Factory'])
})

test('Escape hides the panel', async () => {
  const { host } = renderPanel()
  await heading('2 things need you')

  await userEvent.keyboard('{Escape}')

  expect(host.hidePanel).toHaveBeenCalledOnce()
})

const refusal = (status: number, code: string, detail: string) =>
  new Response(JSON.stringify({ code, detail }), { status, headers: { 'content-type': 'application/problem+json' } })

/** An inbox of one session's question, and the Execution that asks it. */
function asks(kind = 'question', more: object = {}) {
  answers.inbox = {
    github: { readAt: new Date().toISOString(), reachable: true },
    items: [item(3, 'decision_to_make', '2026-12-14T00:00:00Z', { executionId: 'exec-3', ...more })],
  }
  answers['executions/exec-3'] = {
    id: 'exec-3',
    question: { id: 'q-1', kind, text: 'Which?', options: [{ label: 'No' }, { label: 'Yes' }], recommended: 1 },
  }
}

const button = (name: string) => screen.findByRole('button', { name })

test('a choice question offers its options, the recommended one marked, and one press answers it', async () => {
  asks()
  const { host } = renderPanel()

  const no = await button('No: Item 3')
  expect(screen.queryByRole('button', { name: 'Answer: Item 3' })).toBeNull()
  await userEvent.click(await button('Answer in the window…: Item 3'))
  expect(host.openScreen).toHaveBeenCalledWith('/detailing')
  expect(sent).toEqual([])

  expect((await button('Yes (recommended): Item 3')).textContent).toBe('Yes (recommended)')
  await userEvent.click(no)

  expect(sent).toEqual([['PUT', 'executions/exec-3/questions/q-1/answer', { option: 0 }]])
  await expect.poll(() => asked.filter((path) => path === 'inbox').length).toBe(2)
})

test.each([
  ['a question of another kind', () => asks('message')],
  ['a question that no Execution asks', () => asks('question', { executionId: undefined })],
])('%s keeps the button that opens the window', async (_, arrange) => {
  arrange()
  renderPanel()

  expect(await button('Answer: Item 3')).toBeDefined()
  await act(async () => {})
  expect(screen.queryByRole('button', { name: 'No: Item 3' })).toBeNull()
})

test('while an answer is sent, no option sends another', async () => {
  asks()
  const pending = Promise.withResolvers<Response>()
  reply = () => pending.promise
  renderPanel()
  const no = await button('No: Item 3')
  const yes = await button('Yes (recommended): Item 3')

  // Both presses come before anything is drawn again.
  await act(async () => {
    no.click()
    yes.click()
  })

  await expect.poll(() => yes.getAttribute('aria-disabled')).toBe('true')
  await userEvent.click(yes)
  expect(sent).toHaveLength(1)

  await act(async () => pending.resolve(json({})))
  await expect.poll(() => yes.getAttribute('aria-disabled')).toBe('false')
})

test('a stopped pull request is sent for fixes with the head the entry was read with', async () => {
  answers.inbox = {
    github: { readAt: new Date().toISOString(), reachable: true },
    items: [
      item(4, 'pr_to_settle', '2026-12-14T00:00:00Z', {
        pullRequest: { repository: 'o/a', number: 40, url: 'https://github.com/o/a/pull/40' },
        headCommit: 'abc',
        actions: [
          { kind: 'settle', label: 'Settle', confirm: false },
          { kind: 'send_for_fixes', label: 'Have it fixed', confirm: false },
        ],
      }),
    ],
  }
  reply = () => refusal(409, 'stale_head', 'The head has moved on.')
  renderPanel()

  await userEvent.click(await button('Have it fixed: Item 4'))

  expect(sent).toEqual([['POST', 'pull-requests/o/a/40/fixes', { headCommit: 'abc' }]])
  expect(await screen.findByText('The head has moved on.')).toBeDefined()
})

test.each([
  ['github_not_connected', 'GitHub is not connected.'],
  ['github_connection_expired', 'The connection has expired.'],
])('a refusal of %s offers the window at Settings', async (code, detail) => {
  asks()
  reply = () => refusal(409, code, detail)
  const { host } = renderPanel()

  await userEvent.click(await button('No: Item 3'))

  const alert = (await screen.findByText(detail)).closest('[role="alert"]') as HTMLElement
  await userEvent.click(within(alert).getByRole('button', { name: 'Settings' }))
  expect(host.openScreen).toHaveBeenCalledWith('/settings')
})

test.each([
  { paused: false, name: 'Pause dispatch', method: 'PUT' },
  { paused: true, name: 'Resume dispatch', method: 'DELETE' },
])('$name sends it, and shows why it was refused', async ({ paused, name, method }) => {
  if (!paused) answers.dispatch = { slots: { total: 3, free: 2 }, harnesses: [] }
  reply = () => refusal(502, 'factory_unreachable', 'The server did not answer.')
  renderPanel()
  await heading('2 things need you')
  await userEvent.click(screen.getByRole('tab', { name: 'Production' }))

  await userEvent.click(await button(name))

  expect(sent).toEqual([[method, 'dispatch/pause', undefined]])
  expect(await screen.findByText('The server did not answer.')).toBeDefined()
})
