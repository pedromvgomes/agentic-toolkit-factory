import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { expect, test, vi } from 'vitest'
import { ApiProvider } from '../../api/provider.tsx'
import { browserHost, type HostState } from '../../host/index.ts'
import { Repositories } from './repositories.tsx'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const refusal = (code: string, said: { detail?: string } = { detail: 'The detail of the answer.' }) => () =>
  new Response(JSON.stringify({ title: 'Conflict', status: 409, code, ...said }), {
    status: 409,
    headers: { 'content-type': 'application/problem+json' },
  })
const noAnswer = () => Promise.reject(new TypeError('Failed to fetch'))

const github = { readAt: '2026-12-14T09:26:00Z', reachable: true }
const row = (name: string, runs: boolean) => ({
  repository: `pedromvgomes/${name}`,
  covered: true,
  url: `https://github.com/pedromvgomes/${name}`,
  defaultBranch: 'main',
  runsQueuedWork: runs,
  starts: runs ? ['implement'] : [],
  tokenWrites: runs ? ['contents', 'pull_requests'] : [],
  needsYou: 0,
  running: 0,
})
// The rows of the mock data, in `source/app/daemon/internal/mock/cases/repositories.yaml`.
const rows = [row('agentic-toolkit', true), row('agentic-toolkit-factory', true), row('agentic-driver', false)]
const accessUrl = 'https://github.com/apps/agtk-factory/installations/new'
const uncovered = (...names: string[]) => () =>
  json({ github, accessUrl, repositories: names.map((repository) => ({ repository, covered: false })) })

type Answer = () => Response | Promise<Response>

interface Setup {
  /** By method and the end of the address. */
  answers?: Record<string, Answer>
  repositories?: string[] | null
  openGitHub?: () => Promise<boolean>
}

function renderScreen({ answers = {}, repositories = null, openGitHub = async () => true }: Setup = {}) {
  const host = {
    ...browserHost(),
    connection: async () => ({ address: 'http://127.0.0.1:5000' }),
    openGitHub: vi.fn(openGitHub),
  }
  const all: Record<string, Answer> = {
    'GET repositories': () => json({ github, repositories: rows }),
    'GET repositories?covered=false': uncovered('pedromvgomes/hatua', 'pedromvgomes/toleo'),
    'GET github/connection': () =>
      json({ status: 'connected', account: { login: 'pedromvgomes', url: '' }, unavailable: [] }),
    ...answers,
  }
  const asked: string[] = []
  const sent: { request: string; body: unknown }[] = []
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    const name = `${request.method} ${request.url.slice(request.url.indexOf('/api/v1/') + 8)}`
    asked.push(name)
    if (request.method !== 'GET') {
      const text = await request.text()
      sent.push({ request: name, body: text && JSON.parse(text) })
    }
    return all[name]()
  }
  render(
    <MemoryRouter>
      <ApiProvider host={host} fetch={fetch}>
        <Repositories host={host} state={{ repositories } as HostState} onStateChange={() => {}} choose={async () => {}} />
      </ApiProvider>
    </MemoryRouter>,
  )
  return { host, asked, sent, answers: all }
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name })
const cells = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((line) => [...line.children].map((cell) => cell.textContent))

async function openAdd() {
  await screen.findByRole('table')
  await userEvent.click(button('Add a repository…'))
  await screen.findByRole('dialog', { name: 'Add a repository' })
}

async function openChange(name: string) {
  await screen.findByRole('table')
  await userEvent.click(button(`Change ${name}…`))
  await screen.findByRole('dialog', { name: `Change ${name}` })
}

const pictured = [
  ['agentic-toolkitDefault branch main', 'Yes', 'implement-backlog-item', 'Contents, pull requests', 'Change…'],
  ['agentic-toolkit-factoryDefault branch main', 'Yes', 'implement-backlog-item', 'Contents, pull requests', 'Change…'],
  ['agentic-driverDefault branch main', 'No, lists only', 'Nothing', 'No token', 'Change…'],
]

test.each([{ repositories: null }, { repositories: ['pedromvgomes/agentic-driver'] }])(
  'with $repositories chosen in the sidebar, the table has every covered repository',
  async ({ repositories }) => {
    const { asked } = renderScreen({ repositories })
    await screen.findByRole('table')

    expect(cells()).toEqual(pictured)
    expect(screen.getByRole('heading', { level: 2, name: 'Covered 3' })).toBeDefined()
    expect(await screen.findByText(/^Acting on GitHub as pedromvgomes\./)).toBeDefined()
    expect(screen.getByRole('link', { name: 'Change the connection in Settings' }).getAttribute('href')).toBe(
      '/settings',
    )
    expect(asked.toSorted()).toEqual(['GET github/connection', 'GET repositories'])
  },
)

test.each([
  { status: 'expired', words: 'The GitHub connection has expired. Change the connection in Settings' },
  { status: 'not_connected', words: 'GitHub is not connected. Change the connection in Settings' },
])('a connection that is $status is said beside the link to Settings', async ({ status, words }) => {
  renderScreen({ answers: { 'GET github/connection': () => json({ status, unavailable: [] }) } })
  const link = await screen.findByRole('link', { name: 'Change the connection in Settings' })

  await waitFor(() => expect(link.parentElement?.textContent).toBe(words))
})

test('an action the app does not know is shown as it is', async () => {
  renderScreen({
    answers: { 'GET repositories': () => json({ github, repositories: [{ ...rows[0], starts: ['implement', 'new_one'] }] }) },
  })
  await screen.findByRole('table')

  expect(cells()[0][2]).toBe('implement-backlog-item, new_one')
})

test('a failed first read says why and is tried again', async () => {
  const { answers } = renderScreen({ answers: { 'GET repositories': noAnswer } })
  await expect.poll(() => screen.queryByRole('alert')?.textContent).toBe('The Factory cannot be reached.')
  answers['GET repositories'] = () => json({ github, repositories: rows })

  await userEvent.click(button('Try again'))

  await screen.findByRole('table')
  expect(cells()).toEqual(pictured)
})

test('a repository is searched by name and added, with lists only at first', async () => {
  const { sent } = renderScreen({ answers: { 'PUT repositories/pedromvgomes/toleo': () => json(row('toleo', false)) } })
  await openAdd()
  await waitFor(() => radio('hatua'))
  expect(radio('Lists only').checked).toBe(true)
  await userEvent.click(button('Add'))
  expect(sent).toEqual([])

  await userEvent.type(screen.getByRole('textbox', { name: 'Search by name' }), 'TOL')
  expect(screen.queryByRole('radio', { name: 'hatua' })).toBeNull()
  await userEvent.click(radio('toleo'))
  await userEvent.click(button('Add'))

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(sent).toEqual([{ request: 'PUT repositories/pedromvgomes/toleo', body: { runsQueuedWork: false } }])
  expect(document.activeElement).toBe(button('Add a repository…'))
})

test('an added repository is listed and its dialog closed before anything is read again', async () => {
  const path = 'PUT repositories/pedromvgomes/toleo'
  const { answers } = renderScreen({
    answers: {
      [path]: () => {
        answers['GET repositories'] = answers['GET repositories?covered=false'] = () => new Promise(() => {})
        return json(row('toleo', false))
      },
    },
  })
  await openAdd()
  await userEvent.click(await screen.findByRole('radio', { name: 'toleo' }))

  await userEvent.click(button('Add'))

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(button('Change toleo…')).toBeDefined()
})

test('a chosen repository that the search hides is not added', async () => {
  const { sent } = renderScreen()
  await openAdd()
  await userEvent.click(await screen.findByRole('radio', { name: 'hatua' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Search by name' }), 'toleo')

  await userEvent.click(button('Add'))

  expect(sent).toEqual([])
})

const instructions =
  'Not in the list? The Factory sees only the repositories its GitHub App may use. Give it access on GitHub, then come back here.'

test.each([
  { name: 'a full', names: ['pedromvgomes/hatua'], found: 1 },
  { name: 'an empty', names: [], found: 0 },
])('with $name list the instructions show, and access is given on GitHub', async ({ names, found }) => {
  const { host, answers } = renderScreen({ answers: { 'GET repositories?covered=false': uncovered(...names) } })
  await openAdd()
  const give = await screen.findByRole('button', { name: 'Give access on GitHub' })
  expect(screen.getByText(instructions)).toBeDefined()
  // The two others are what the Factory does there.
  expect(screen.getAllByRole('radio')).toHaveLength(found + 2)

  await userEvent.click(give)
  expect(host.openGitHub).toHaveBeenCalledExactlyOnceWith(accessUrl)
  answers['GET repositories?covered=false'] = uncovered(...names, 'pedromvgomes/later')
  act(() => void window.dispatchEvent(new Event('focus')))

  expect(await screen.findByRole('radio', { name: 'later' })).toBeDefined()
})

test('an address the host refuses to open says why in the dialog', async () => {
  renderScreen({ openGitHub: () => Promise.reject(new Error('Refused by the host.')) })
  await openAdd()

  await userEvent.click(await screen.findByRole('button', { name: 'Give access on GitHub' }))

  expect(await screen.findByText('Refused by the host.')).toBeDefined()
})

test('a change sends the new choice and closes the dialog', async () => {
  const path = 'PUT repositories/pedromvgomes/agentic-driver'
  const { sent } = renderScreen({ answers: { [path]: () => json(row('agentic-driver', true)) } })
  await openChange('agentic-driver')
  expect(radio('Lists only').checked).toBe(true)

  await userEvent.click(radio('Runs queued work'))
  await userEvent.click(button('Save'))

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(sent).toEqual([{ request: path, body: { runsQueuedWork: true } }])
  expect(document.activeElement).toBe(button('Change agentic-driver…'))
})

test('a repository is removed only after a confirmation', async () => {
  const path = 'DELETE repositories/pedromvgomes/agentic-driver'
  const { sent, answers } = renderScreen({
    answers: {
      [path]: () => {
        answers['GET repositories'] = () => json({ github, repositories: rows.slice(0, 2) })
        return new Response(null, { status: 204 })
      },
    },
  })
  await openChange('agentic-driver')

  await userEvent.click(button('Stop covering…'))
  const question = await screen.findByRole('alertdialog', { name: 'Stop covering agentic-driver?' })
  expect(
    within(question).getByText(/^agentic-driver leaves every list, and nothing starts there\. Nothing on GitHub changes\./),
  ).toBeDefined()
  expect(sent).toEqual([])
  await userEvent.click(within(question).getByRole('button', { name: 'Stop covering' }))

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(sent).toEqual([{ request: path, body: '' }])
  expect(cells()).toEqual(pictured.slice(0, 2))
  expect(document.activeElement).toBe(button('Add a repository…'))
})

test('a dialog stays open while its action is under way', async () => {
  renderScreen({ answers: { 'PUT repositories/pedromvgomes/agentic-driver': () => new Promise(() => {}) } })
  await openChange('agentic-driver')
  await userEvent.click(button('Save'))
  await screen.findByRole('button', { name: 'Saving…' })

  await userEvent.click(button('Cancel'))
  await userEvent.keyboard('{Escape}')

  expect(screen.getByRole('dialog', { name: 'Change agentic-driver' })).toBeDefined()
})

const notConnected = 'GitHub is not connected. Connect it in Settings.'
const expired = 'The GitHub connection has expired. Renew it in Settings.'
const unreachable = 'GitHub is not answering, so nothing was changed. Try again later.'
const refusals: { name: string; answer: Answer; words: string }[] = [
  {
    name: 'repository_not_available',
    answer: refusal('repository_not_available'),
    words: 'The Factory cannot reach this repository. Give its GitHub App access, then try again.',
  },
  { name: 'github_not_connected', answer: refusal('github_not_connected'), words: notConnected },
  { name: 'github_connection_expired', answer: refusal('github_connection_expired'), words: expired },
  { name: 'github_unreachable', answer: refusal('github_unreachable'), words: unreachable },
  { name: 'an unknown code', answer: refusal('new_code', { detail: '<b>No.</b>' }), words: '<b>No.</b>' },
  { name: 'an unknown code without a detail', answer: refusal('new_code', {}), words: 'Conflict' },
  {
    name: 'an answer without a problem',
    answer: () => new Response('', { status: 502 }),
    words: 'The Factory answered with an error (502).',
  },
  {
    name: 'no answer at all',
    answer: noAnswer,
    words: 'The Factory cannot be reached, so it is not known whether this was done.',
  },
]

/** The words in the dialog, whose "Settings" is a link. */
async function expectWords(words: string) {
  const alerts = () => screen.getAllByRole('alert').map((alert) => alert.textContent)
  await waitFor(() => expect(alerts().filter(Boolean)).toEqual([words]))
  const link = within(screen.getByRole('dialog')).queryByRole('link', { name: 'Settings' })
  expect(link?.getAttribute('href')).toBe(words.endsWith('in Settings.') ? '/settings' : undefined)
}

test.each(refusals)('adding refused with $name says so and keeps the dialog', async ({ answer, words }) => {
  renderScreen({ answers: { 'PUT repositories/pedromvgomes/toleo': answer } })
  await openAdd()
  await userEvent.click(await screen.findByRole('radio', { name: 'toleo' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Search by name' }), 'tol')
  await userEvent.click(radio('Runs queued work'))

  await userEvent.click(button('Add'))

  await expectWords(words)
  expect(radio('toleo').checked).toBe(true)
  expect(radio('Runs queued work').checked).toBe(true)
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Search by name' }).value).toBe('tol')
})

test.each(refusals)('a change refused with $name says so and keeps the dialog', async ({ answer, words }) => {
  renderScreen({ answers: { 'PUT repositories/pedromvgomes/agentic-driver': answer } })
  await openChange('agentic-driver')
  await userEvent.click(radio('Runs queued work'))

  await userEvent.click(button('Save'))

  await expectWords(words)
  expect(radio('Runs queued work').checked).toBe(true)
})

test.each(refusals)('removing refused with $name says so and keeps the question', async ({ answer, words }) => {
  renderScreen({ answers: { 'DELETE repositories/pedromvgomes/agentic-driver': answer } })
  await openChange('agentic-driver')
  await userEvent.click(button('Stop covering…'))

  await userEvent.click(await screen.findByRole('button', { name: 'Stop covering' }))

  await expectWords(words)
  const question = screen.getByRole('alertdialog', { name: 'Stop covering agentic-driver?' })
  expect(question.contains(document.activeElement)).toBe(true)

  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(screen.getByRole('dialog', { name: 'Change agentic-driver' })).toBeDefined()
})

test('asking again to remove a repository shows no refusal of the earlier removal', async () => {
  renderScreen({ answers: { 'DELETE repositories/pedromvgomes/agentic-driver': noAnswer } })
  await openChange('agentic-driver')
  await userEvent.click(button('Stop covering…'))
  await userEvent.click(await screen.findByRole('button', { name: 'Stop covering' }))
  await waitFor(() => expect(within(screen.getByRole('alertdialog')).getByRole('alert').textContent).not.toBe(''))
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())

  await userEvent.click(button('Stop covering…'))

  expect(within(await screen.findByRole('alertdialog')).getByRole('alert').textContent).toBe('')
})

test('the dialogs stay open while a removal is under way', async () => {
  renderScreen({ answers: { 'DELETE repositories/pedromvgomes/agentic-driver': () => new Promise(() => {}) } })
  await openChange('agentic-driver')
  await userEvent.click(button('Stop covering…'))
  await userEvent.click(await screen.findByRole('button', { name: 'Stop covering' }))

  await userEvent.keyboard('{Escape}')

  expect(screen.getByRole('dialog', { name: 'Change agentic-driver' })).toBeDefined()
  expect(screen.getByRole('alertdialog')).toBeDefined()
})

test.each([
  { name: 'github_not_connected', answer: refusal('github_not_connected'), words: notConnected },
  { name: 'github_connection_expired', answer: refusal('github_connection_expired'), words: expired },
  { name: 'github_unreachable', answer: refusal('github_unreachable'), words: unreachable },
  { name: 'no answer', answer: noAnswer, words: 'The Factory cannot be reached.' },
])('a list refused with $name has the words in its place, and is tried again', async ({ answer, words }) => {
  const { answers } = renderScreen({ answers: { 'GET repositories?covered=false': answer } })
  await openAdd()
  await expectWords(words)
  expect(screen.queryByRole('radiogroup', { name: 'Repository' })).toBeNull()
  answers['GET repositories?covered=false'] = uncovered('pedromvgomes/hatua')

  await userEvent.click(button('Try again'))

  expect(await screen.findByRole('radio', { name: 'hatua' })).toBeDefined()
})
