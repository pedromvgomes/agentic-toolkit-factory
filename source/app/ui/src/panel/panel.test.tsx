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
    events: { events: [] },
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
  vi.useRealTimers()
  vi.restoreAllMocks()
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
/** Waits out the time in which a press on an option is ignored after the list moved. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 500)))

test('a choice question offers its options, the recommended one marked, and one press answers it', async () => {
  asks()
  const { host } = renderPanel()

  const no = await button('No: Which?')
  expect(screen.queryByRole('button', { name: 'Answer: Item 3' })).toBeNull()
  await userEvent.click(await button('Answer in the window…: Which?'))
  expect(host.openScreen).toHaveBeenCalledWith('/detailing')
  expect(sent).toEqual([])

  expect((await button('Yes (recommended): Which?')).textContent).toBe('Yes (recommended)')
  await settle()
  await userEvent.click(no)

  expect(sent).toEqual([['PUT', 'executions/exec-3/questions/q-1/answer', { option: 0 }]])
  await expect.poll(() => asked.filter((path) => path === 'inbox').length).toBe(2)
})

test('a row that offers options shows the words of the question they answer, not those of the entry', async () => {
  asks('question', { headline: 'An older question' })
  renderPanel()

  await button('No: Which?')

  const row = within(screen.getByRole('tabpanel')).getByRole('listitem')
  expect(row.querySelector('.panel-name')?.textContent).toBe('Which?')
  expect(screen.queryByText('An older question')).toBeNull()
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

test('a press on an option as it appears sends nothing, and a later press answers', async () => {
  asks()
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000)
  renderPanel()
  const no = await button('No: Which?')

  clock.mockReturnValue(1499)
  await userEvent.click(no)
  expect(sent).toEqual([])

  clock.mockReturnValue(1500)
  await userEvent.click(no)
  expect(sent).toHaveLength(1)
})

test.each(['appear', 'go'])('a press on an option right after the options of another row %s sends nothing', async (change) => {
  asks()
  const inbox = answers.inbox as { items: object[] }
  const first = inbox.items[0]
  answers.inbox = { ...inbox, items: [first, item(6, 'decision_to_make', '2026-12-15T00:00:00Z', { executionId: 'exec-6' })] }
  const other = Promise.withResolvers<Response>()
  const answered = globalThis.fetch
  vi.stubGlobal('fetch', async (input: Request | string | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    return request.url.includes('exec-6') ? other.promise : answered(request)
  })
  const appeared = () =>
    act(async () =>
      other.resolve(
        json({ id: 'exec-6', question: { id: 'q-6', kind: 'question', text: 'Other?', options: [{ label: 'Go' }] } }),
      ),
    )
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000)
  renderPanel()
  const no = await button('No: Which?')
  if (change === 'go') {
    await appeared()
    await button('Go: Other?')
  }

  clock.mockReturnValue(2000)
  if (change === 'appear') {
    await appeared()
    await button('Go: Other?')
  } else {
    answers.inbox = { ...inbox, items: [first] }
    await act(async () => void window.dispatchEvent(new Event(shownEvent)))
    await expect.poll(() => screen.queryByRole('button', { name: 'Go: Other?' })).toBeNull()
  }
  await userEvent.click(no)
  expect(sent).toEqual([])

  clock.mockReturnValue(2500)
  await userEvent.click(no)
  expect(sent).toHaveLength(1)
})

test('a press on an option right after a row without a question appears above it sends nothing', async () => {
  asks()
  const inbox = answers.inbox as { items: object[] }
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000)
  renderPanel()
  const no = await button('No: Which?')

  clock.mockReturnValue(2000)
  answers.inbox = { ...inbox, items: [...inbox.items, item(6, 'decision_to_make', '2026-12-15T00:00:00Z')] }
  await act(async () => void window.dispatchEvent(new Event(shownEvent)))
  await button('Answer: Item 6')
  await userEvent.click(no)
  expect(sent).toEqual([])

  clock.mockReturnValue(2500)
  await userEvent.click(no)
  expect(sent).toHaveLength(1)
})

test('an action that was refused is sent again by the next press', async () => {
  reply = () => refusal(502, 'factory_unreachable', 'The server did not answer.')
  renderPanel()
  await userEvent.click(await screen.findByRole('tab', { name: 'Production' }))
  const resume = await button('Resume dispatch')

  await userEvent.click(resume)
  await screen.findByText('The server did not answer.')
  await expect.poll(() => resume.getAttribute('aria-disabled')).not.toBe('true')
  await userEvent.click(resume)

  await expect.poll(() => sent).toHaveLength(2)
})

test('while an answer is sent, no option sends another', async () => {
  asks()
  const pending = Promise.withResolvers<Response>()
  reply = () => pending.promise
  renderPanel()
  const no = await button('No: Which?')
  const yes = await button('Yes (recommended): Which?')

  await settle()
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

test('an answered question offers no option until it is read again, and then the row shows what was read', async () => {
  asks()
  const held = holdReadsAfterSending()
  renderPanel()
  const no = await button('No: Which?')
  await settle()
  await userEvent.click(no)
  await expect.poll(() => held.reads).toBeGreaterThan(0)
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))

  const yes = await button('Yes (recommended): Which?')
  expect(yes.getAttribute('aria-disabled')).toBe('true')
  await userEvent.click(yes)
  expect(sent).toHaveLength(1)

  answers['executions/exec-3'] = {
    id: 'exec-3',
    question: { id: 'q-2', kind: 'question', text: 'And then?', options: [{ label: 'Stop' }, { label: 'Go' }] },
  }
  await act(async () => held.release())

  const go = await button('Go: And then?')
  await expect.poll(() => go.getAttribute('aria-disabled')).toBe('false')
  expect(screen.queryByRole('button', { name: 'No: Which?' })).toBeNull()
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

  const no = await button('No: Which?')
  await settle()
  await userEvent.click(no)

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

test.each([
  { action: 'an answer', arrange: () => asks(), press: 'No: Which?' },
  {
    action: 'Have it fixed',
    arrange: () => {
      const more = {
        pullRequest: { ...issue(4), url: 'https://github.com/o/a/pull/4' },
        headCommit: 'abc',
        actions: [
          { kind: 'settle', label: 'Settle', confirm: false },
          { kind: 'send_for_fixes', label: 'Have it fixed', confirm: false },
        ],
      }
      answers.inbox = {
        github: { readAt: new Date().toISOString(), reachable: true },
        items: [item(4, 'pr_to_settle', '2026-12-14T00:00:00Z', more)],
      }
    },
    press: 'Have it fixed: Item 4',
  },
  {
    action: 'Pause dispatch',
    arrange: () => {
      answers.dispatch = { slots: { total: 3, free: 2 }, harnesses: [] }
    },
    press: 'Pause dispatch',
  },
])('a refusal of $action shows while the reads after it are pending', async ({ action, arrange, press }) => {
  arrange()
  const held = holdReadsAfterSending()
  reply = () => refusal(409, 'stale', 'It has moved on.')
  renderPanel()
  if (action === 'Pause dispatch') await userEvent.click(await screen.findByRole('tab', { name: 'Production' }))

  const pressed = await button(press)
  await settle()
  await userEvent.click(pressed)

  expect(await screen.findByText('It has moved on.')).toBeDefined()
  await expect.poll(() => held.reads).toBeGreaterThan(0)
})

const dialog = () => screen.findByRole('alertdialog')
const confirmIn = async (name: string) => within(await dialog()).getByRole('button', { name })

/** An inbox of one entry with this action, and what its dialog reads. */
function acts(kind: string, label: string, read: object, more: object = {}) {
  const pull = kind === 'merge' || kind === 'review_release'
  const action = { kind, label, confirm: true }
  answers.inbox = {
    github: { readAt: new Date().toISOString(), reachable: true },
    items: [
      item(5, pull ? 'pr_to_merge' : 'item_to_queue', '2026-12-14T00:00:00Z', {
        actions: pull ? [action] : [{ kind: 'read', label: 'Read', confirm: false }, action],
        ...(pull && { pullRequest: { ...issue(5), url: 'https://github.com/o/a/pull/5' }, headCommit: 'head-1' }),
        ...more,
      }),
    ],
  }
  answers[pull ? 'pull-requests/o/a/5' : 'backlog/o/a/5'] = read
}

const backlogItem = (title: string, bodyHash: string, actions: object[]) => ({ issue: issue(5), title, bodyHash, actions })
const pullRequest = (title: string, headCommit: string, more: object = {}) => ({
  title,
  headCommit,
  risk: { level: 'low', reason: 'Docs only' },
  actions: [{ kind: 'merge', label: 'Merge', confirm: false }],
  ...more,
})
const release = { risk: { level: 'high', reason: 'Publishes' }, release: { module: 'm', version: 'v2' } }
const queue = { kind: 'queue', label: 'Queue', confirm: true }
const passes = (count?: number) => ({ kind: 'allow_passes', label: 'Allow', confirm: true, passes: count })

/** Everything that makes the page read again while it stays open. */
async function readAgain() {
  const before = asked.filter((path) => path === 'inbox').length
  await act(async () => void window.dispatchEvent(new Event('focus')))
  await act(async () => void window.dispatchEvent(new Event(shownEvent)))
  await act(() => vi.advanceTimersByTimeAsync(31_000))
  expect(asked.filter((path) => path === 'inbox').length).toBeGreaterThan(before)
}

test.each([
  {
    name: 'Queue',
    arrange: (now: boolean) =>
      acts('queue', 'Queue', now ? backlogItem('Shown', 'hash-1', [queue]) : backlogItem('Later', 'hash-2', [])),
    path: 'backlog/o/a/5',
    words: ['which this panel does not show'],
    confirm: 'Queue',
    sends: ['PUT', 'backlog/o/a/5/queue', { bodyHash: 'hash-1' }],
  },
  {
    name: 'Allow 2 more passes',
    arrange: (now: boolean) =>
      acts('allow_passes', 'Allow 2 more passes', backlogItem(now ? 'Shown' : 'Later', now ? 'hash-1' : 'hash-2', [passes(now ? 3 : 4)])),
    path: 'backlog/o/a/5',
    words: ['3 more review passes.', 'which this panel does not show'],
    confirm: 'Allow passes',
    sends: ['PUT', 'backlog/o/a/5/queue', { bodyHash: 'hash-1', passes: 3 }],
  },
  {
    name: 'Merge',
    arrange: (now: boolean) =>
      acts(
        'merge',
        'Merge',
        now ? pullRequest('Shown', 'head-1') : pullRequest('Later', 'head-2', release),
        now ? {} : { headCommit: 'head-2' },
      ),
    path: 'pull-requests/o/a/5',
    words: ['o/a#5', 'Merging cannot be undone.', 'Risk: low. Docs only'],
    confirm: 'Merge',
    sends: ['PUT', 'pull-requests/o/a/5/merge', { headCommit: 'head-1' }],
  },
  {
    name: 'Review release',
    arrange: (now: boolean) =>
      acts(
        'review_release',
        'Review release',
        now ? pullRequest('Shown', 'head-1', { ...release, confirmation: 'It publishes m.' }) : pullRequest('Later', 'head-2'),
        now ? {} : { headCommit: 'head-2' },
      ),
    path: 'pull-requests/o/a/5',
    words: ['It publishes m.', 'Risk: high. Publishes', 'Releases m v2.'],
    confirm: 'Merge',
    sends: ['PUT', 'pull-requests/o/a/5/merge', { headCommit: 'head-1', confirmed: true }],
  },
])('the dialog of $name reads once, and sends what it showed', async ({ name, arrange, path, words, confirm, sends }) => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  arrange(true)
  renderPanel()
  const opener = await button(`${name}: Item 5`)
  opener.click()
  await within(await dialog()).findByText('Shown')
  for (const said of words) expect((await dialog()).textContent).toContain(said)
  expect(sent).toEqual([])

  arrange(false)
  await readAgain()
  expect(within(await dialog()).getByText('Shown')).toBeDefined()
  expect(asked.filter((each) => each === path)).toHaveLength(1)
  ;(await confirmIn(confirm)).click()

  await expect.poll(() => screen.queryByRole('alertdialog')).toBeNull()
  expect(sent).toEqual([sends])
  expect(document.activeElement).toBe(opener)

  opener.click()
  expect(await within(await dialog()).findByText('Later')).toBeDefined()
})

test('the dialog of Stop names and stops the Execution it was opened on, when the list has moved on', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  answers.running = { executions: [execution(7, { startedBy: 'label' })] }
  reply = () => refusal(409, 'execution_finished', 'The Execution has already ended.')
  renderPanel()
  await heading('2 things need you')
  await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByRole('tab', { name: 'Production' }))
  const opener = await button('Stop: Work 7')
  opener.click()

  answers.running = { executions: [execution(6)] }
  await readAgain()
  expect(opener.isConnected).toBe(false)
  expect((await dialog()).textContent).toContain('Work 7Its work stops, and its item waits to be queued again.')
  ;(await confirmIn('Stop')).click()

  expect(await within(await dialog()).findByText('The Execution has already ended.')).toBeDefined()
  expect(sent).toEqual([['PUT', 'executions/7/cancellation', undefined]])
})

test('a dialog sends nothing before its read, and says when that failed', async () => {
  acts('queue', 'Queue', {})
  const read = Promise.withResolvers<Response>()
  const answered = globalThis.fetch
  vi.stubGlobal('fetch', (input: Request) =>
    new Request(input).url.includes('/backlog/') ? read.promise : answered(input),
  )
  const { host } = renderPanel()
  await userEvent.click(await button('Queue: Item 5'))

  const confirm = await confirmIn('Queue')
  expect(confirm.getAttribute('aria-disabled')).toBe('true')
  await userEvent.click(confirm)
  await act(async () => read.resolve(refusal(409, 'github_not_connected', 'GitHub is not connected.')))
  await userEvent.click(confirm)

  expect(sent).toEqual([])
  expect(await within(await dialog()).findByText('GitHub is not connected.')).toBeDefined()
  await userEvent.click(await confirmIn('Settings'))
  expect(host.openScreen).toHaveBeenCalledWith('/settings')
})

test.each([
  { name: 'Queue', kind: 'queue', read: backlogItem('Shown', 'h', [passes(2)]), confirm: 'Queue', says: /no longer be done/ },
  { name: 'Allow', kind: 'allow_passes', read: backlogItem('Shown', 'h', [passes()]), confirm: 'Allow passes', says: /no longer be done/ },
  { name: 'Merge', kind: 'merge', read: pullRequest('Shown', 'h', { actions: [] }), confirm: 'Merge', says: /no longer be merged/ },
])('the dialog of $name says when the read does not offer it', async ({ name, kind, read, confirm, says }) => {
  acts(kind, name, read)
  renderPanel()
  await userEvent.click(await button(`${name}: Item 5`))

  expect(await within(await dialog()).findByText(says)).toBeDefined()
  await userEvent.click(await confirmIn(confirm))

  expect(sent).toEqual([])
})

test('the dialog of Merge sends nothing when the head has moved since the list was read', async () => {
  acts('merge', 'Merge', pullRequest('Shown', 'head-2'))
  renderPanel()
  await userEvent.click(await button('Merge: Item 5'))

  expect(await within(await dialog()).findByText('The pull request has new commits since the list was read.')).toBeDefined()
  const confirm = await confirmIn('Merge')
  expect(confirm.getAttribute('aria-disabled')).toBe('true')
  await userEvent.click(confirm)

  expect(sent).toEqual([])
})

test('Escape closes an open dialog and leaves the panel, and the next Escape hides it', async () => {
  acts('merge', 'Merge', pullRequest('Shown', 'head-1'))
  const { host } = renderPanel()
  const opener = await button('Merge: Item 5')
  await userEvent.click(opener)
  await within(await dialog()).findByText('Shown')

  await userEvent.keyboard('{Escape}')

  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(host.hidePanel).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(opener)
  await userEvent.keyboard('{Escape}')
  expect(host.hidePanel).toHaveBeenCalledOnce()
  expect(sent).toEqual([])
})

test('a dialog sends once, stays open on a refusal and is dropped with the panel', async () => {
  acts('merge', 'Merge', pullRequest('Shown', 'head-1'))
  const pending = Promise.withResolvers<Response>()
  reply = () => pending.promise
  renderPanel()
  await userEvent.click(await button('Merge: Item 5'))
  await within(await dialog()).findByText('Shown')
  const confirm = await confirmIn('Merge')
  await act(async () => {
    confirm.click()
    confirm.click()
  })
  await expect.poll(() => confirm.getAttribute('aria-disabled')).toBe('true')
  await userEvent.keyboard('{Escape}')
  expect(await dialog()).toBeDefined()

  await act(async () => pending.resolve(refusal(409, 'stale_head', 'The head has moved on.')))
  expect(await within(await dialog()).findByText('The head has moved on.')).toBeDefined()
  expect(sent).toHaveLength(1)

  await tellPage(false)
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(sent).toHaveLength(1)
})

/** Holds every read that comes after the first change, until `release` is called. */
function holdReadsAfterSending() {
  const answered = globalThis.fetch
  const gate = Promise.withResolvers<void>()
  const held = { reads: 0, release: gate.resolve }
  vi.stubGlobal('fetch', async (input: Request | string | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (sent.length > 0 && request.method === 'GET') {
      held.reads += 1
      await gate.promise
    }
    return answered(request)
  })
  return held
}

const dialogs = [
  { name: 'Merge', opener: 'Merge: Item 5', arrange: () => acts('merge', 'Merge', pullRequest('Shown', 'head-1')) },
  { name: 'Queue', opener: 'Queue: Item 5', arrange: () => acts('queue', 'Queue', backlogItem('Shown', 'hash-1', [queue])) },
  { name: 'Stop', opener: 'Stop: Work 7', arrange: () => {} },
]
const outcomes = [
  { outcome: 'closes on success', answer: () => json({}), says: undefined },
  { outcome: 'shows a refusal', answer: () => refusal(409, 'stale', 'It has moved on.'), says: 'It has moved on.' },
]

test.each(dialogs.flatMap((each) => outcomes.map((outcome) => ({ ...each, ...outcome }))))(
  'the dialog of $name $outcome while the reads after it are pending',
  async ({ name, opener, arrange, answer, says }) => {
    arrange()
    const held = holdReadsAfterSending()
    reply = answer
    renderPanel()
    if (name === 'Stop') await userEvent.click(await screen.findByRole('tab', { name: 'Production' }))
    await userEvent.click(await button(opener))
    const confirm = await confirmIn(name)
    await expect.poll(() => confirm.getAttribute('aria-disabled')).toBe('false')

    await userEvent.click(confirm)

    if (says) expect(await within(await dialog()).findByText(says)).toBeDefined()
    else await expect.poll(() => screen.queryByRole('alertdialog')).toBeNull()
    await expect.poll(() => held.reads).toBeGreaterThan(0)
  },
)

test('the link of a queue dialog opens the item on GitHub', async () => {
  acts('queue', 'Queue', backlogItem('Shown', 'h', [queue]))
  const { host } = renderPanel()
  await userEvent.click(await button('Queue: Item 5'))

  await userEvent.click(await within(await dialog()).findByRole('button', { name: 'o/a#5' }))

  expect(host.openGitHub).toHaveBeenCalledWith('https://github.com/o/a/issues/5')
  expect(await dialog()).toBeDefined()
})

test('a merge that asks for no confirmation opens the window', async () => {
  acts('merge', 'Merge', {}, { actions: [{ kind: 'merge', label: 'Merge', confirm: false }] })
  const { host } = renderPanel()

  await userEvent.click(await button('Merge: Item 5'))

  expect(host.openScreen).toHaveBeenCalledWith('/merge')
  expect(screen.queryByRole('alertdialog')).toBeNull()
})

const pull = (number: number) => ({ repository: 'o/a', number, url: `https://github.com/o/a/pull/${number}` })
const stopped = (id: number, more: object = {}) => ({
  id: `stopped-${id}`,
  kind: 'stopped',
  at: '2026-12-14T07:00:00',
  executionId: String(id),
  repository: 'o/a',
  title: `Work ${id}`,
  reason: 'The session ended with an error',
  ...more,
})

/** Shows the Activity tab at 09:26 of 14 December, by this computer's clock. */
async function showActivity(more: Partial<Host> = {}) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-14T09:26:00'))
  const panel = renderPanel({}, more)
  await heading('2 things need you')
  await userEvent.click(screen.getByRole('tab', { name: 'Activity' }))
  return { ...panel, body: screen.getByRole('tabpanel') }
}

const eventRows = (body: HTMLElement) => within(body).getAllByRole('listitem')

test('Activity lists the events of every repository as the server orders them, with a date on an older one', async () => {
  answers.events = {
    events: [
      { id: 'a', kind: 'merged', at: '2026-12-14T09:21:00', pullRequest: pull(3), title: 'Bump a version' },
      { id: 'b', kind: 'pull_request_opened', at: '2026-12-14T09:02:00', pullRequest: pull(4), title: 'Name routes' },
      stopped(5, { issue: issue(5) }),
      { id: 'c', kind: 'held', at: '2026-12-14T07:00:00', count: 4 },
      { id: 'd', kind: 'held', at: '2026-12-13T07:55:00', count: 1 },
      stopped(6, { at: '2026-12-12T08:40:00' }),
    ],
    nextCursor: 'more',
  }

  const { body } = await showActivity()

  await expect
    .poll(() => eventRows(body).map((row) => [...row.querySelectorAll('p')].map((line) => line.textContent)))
    .toEqual([
      ['09:21 Merged · Bump a version', 'o/a#3'],
      ['09:02 PR opened · Name routes', 'o/a#4'],
      ['07:00 Stopped · Work 5', 'The session ended with an error · o/a#5'],
      ['07:00 Held overnight · 4 new entries during quiet hours'],
      ['13 Dec 07:55 Held overnight · 1 new entry during quiet hours'],
      ['12 Dec 08:40 Stopped · Work 6', 'The session ended with an error · o/a'],
    ])
  // One read, with no repository, size or cursor: the next page is not asked for.
  expect(asked.filter((path) => path.startsWith('events'))).toEqual(['events'])
})

test('the references of Activity open the pull request, and the issue of a stopped row', async () => {
  answers.events = {
    events: [
      { id: 'a', kind: 'merged', at: '2026-12-14T09:21:00', pullRequest: pull(3), title: 'Bump a version' },
      stopped(5, { issue: issue(5) }),
    ],
  }
  const { host, body } = await showActivity()

  await userEvent.click(await within(body).findByRole('button', { name: 'o/a#3' }))
  await userEvent.click(within(body).getByRole('button', { name: 'o/a#5' }))

  expect(vi.mocked(host.openGitHub).mock.calls).toEqual([
    ['https://github.com/o/a/pull/3'],
    ['https://github.com/o/a/issues/5'],
  ])
})

test('an event of a kind the app does not know shows no row, and with no row nothing is recent', async () => {
  answers.events = { events: [{ id: 'a', kind: 'new_kind', at: '2026-12-14T09:21:00' }] }

  const { body } = await showActivity()

  expect(await within(body).findByText('Nothing recent.')).toBeDefined()
  expect(within(body).queryByRole('listitem')).toBeNull()
})

test('a failed read of the events shows in Activity and leaves the line at the foot', async () => {
  answers.events = json({}, 500)

  const { body } = await showActivity()

  expect(await within(body).findByText('The Factory cannot be reached.')).toBeDefined()
  expect(screen.getByText(/^Up to date, /)).toBeDefined()
})

test.each([
  { list: 'the rows', events: [stopped(5)], kept: 'Work 5' },
  { list: 'an empty list', events: [], kept: 'Nothing recent.' },
])('a failed later read of the events says so above $list, which stays', async ({ events, kept }) => {
  answers.events = { events }
  const { body } = await showActivity()
  expect(await within(body).findByText(kept, { exact: false })).toBeDefined()
  answers.events = json({}, 500)

  await act(async () => void window.dispatchEvent(new Event(shownEvent)))

  const failure = await within(body).findByText('The Factory cannot be reached.')
  const read = within(body).getByText(kept, { exact: false })
  expect(failure.compareDocumentPosition(read) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.getByText(/^Up to date, /)).toBeDefined()
})

test('a showing of the panel reads the events again', async () => {
  const { body } = await showActivity()
  expect(await within(body).findByText('Nothing recent.')).toBeDefined()
  answers.events = { events: [{ id: 'a', kind: 'held', at: '2026-12-14T07:00:00', count: 2 }] }

  await act(async () => void window.dispatchEvent(new Event(shownEvent)))

  await expect.poll(() => within(body).queryAllByRole('listitem')).toHaveLength(1)
})
