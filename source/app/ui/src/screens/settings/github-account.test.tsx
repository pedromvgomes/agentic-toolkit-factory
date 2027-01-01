import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { ApiProvider } from '../../api/provider.tsx'
import { browserHost } from '../../host/index.ts'
import { GitHubAccount } from './github-account.tsx'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const refusal = () =>
  new Response(JSON.stringify({ title: 'Forbidden', status: 403, code: 'forbidden', detail: 'forbidden' }), {
    status: 403,
    headers: { 'content-type': 'application/problem+json' },
  })
const signedOut = () =>
  new Response(
    JSON.stringify({ title: 'Unauthorized', status: 401, code: 'unauthorized', detail: 'authentication required' }),
    { status: 401, headers: { 'content-type': 'application/problem+json' } },
  )
const noAnswer = () => Promise.reject(new TypeError('Failed to fetch'))

const account = { login: 'pedromvgomes', url: 'https://github.com/pedromvgomes' }
const unavailable = ['Queuing', 'Answering', 'Approving', 'Merging']
const connected = { status: 'connected', account, unavailable: [] }
const expired = { status: 'expired', account, unavailable }
const notConnected = { status: 'not_connected', unavailable }
const authorizeUrl = 'https://github.com/login/oauth/authorize?state=abc'

const START = 'POST /api/v1/github/connection/authorizations'
const END = 'DELETE /api/v1/github/connection'
const READ = 'GET /api/v1/github/connection'

type Answer = () => Response | Promise<Response>

function renderAccount(answers: Record<string, Answer> = {}, openGitHub = async () => true) {
  const host = {
    ...browserHost(),
    connection: async () => ({ address: 'http://127.0.0.1:5000' }),
    openGitHub: vi.fn(openGitHub),
  }
  const all: Record<string, Answer> = {
    [READ]: () => json(connected),
    [START]: () => json({ authorizeUrl, expiresAt: '2026-12-14T09:36:00Z' }, 201),
    ...answers,
  }
  const asked: string[] = []
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    const name = `${request.method} ${new URL(request.url).pathname}`
    asked.push(name)
    return all[name]()
  }
  render(
    <ApiProvider host={host} fetch={fetch}>
      <GitHubAccount host={host} />
    </ApiProvider>,
  )
  return { host, asked, answers: all }
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const buttons = () => screen.getAllByRole('button').map((one) => one.textContent)
const focus = () => act(() => void window.dispatchEvent(new Event('focus')))

test.each([
  {
    connection: connected,
    text: 'Acting as pedromvgomes. The connection is kept on the server, never on this Mac.',
    offered: ['Reconnect…', 'Disconnect…'],
  },
  {
    connection: expired,
    text: 'The connection as pedromvgomes has expired. Not working: Queuing, Answering, Approving, Merging.',
    offered: ['Renew…', 'Disconnect…'],
  },
  {
    connection: notConnected,
    text: 'Not connected. Not working: Queuing, Answering, Approving, Merging.',
    offered: ['Connect…'],
  },
])('a $connection.status connection says so and offers $offered', async ({ connection, text, offered }) => {
  renderAccount({ [READ]: () => json(connection) })

  await waitFor(() => expect(screen.getByText('GitHub').nextElementSibling?.textContent).toBe(text))
  expect(buttons()).toEqual(offered)
})

test.each([
  { connection: connected, label: 'Reconnect…' },
  { connection: expired, label: 'Renew…' },
  { connection: notConnected, label: 'Connect…' },
])('"$label" opens the address of the answer and reads the connection on return', async ({ connection, label }) => {
  const { host, asked } = renderAccount({ [READ]: () => json(connection) })

  await userEvent.click(await screen.findByRole('button', { name: label }))

  await waitFor(() => expect(host.openGitHub).toHaveBeenCalledExactlyOnceWith(authorizeUrl))
  expect(screen.getByRole('status').textContent).toBe('Finish in the browser.')
  // Once at first, and once because the action was one.
  await waitFor(() => expect(asked).toEqual([READ, START, READ]))

  focus()

  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(''))
  await waitFor(() => expect(asked).toEqual([READ, START, READ, READ]))
})

test('an address the host refuses to open says why, and nothing waits for the browser', async () => {
  renderAccount({}, () => Promise.reject(new Error('Refused by the host.')))

  await userEvent.click(await screen.findByRole('button', { name: 'Reconnect…' }))

  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Refused by the host.'))
  expect(screen.getByRole('status').textContent).toBe('')
})

test.each([
  { name: 'a forbidden account', answer: refusal, words: 'This account is not allowed.' },
  { name: 'no sign-in', answer: signedOut, words: 'You are not signed in.' },
  {
    name: 'no answer',
    answer: noAnswer,
    words: 'The Factory cannot be reached, so it is not known whether this was done.',
  },
])('a start refused with $name shows its words and opens nothing', async ({ answer, words }) => {
  const { host } = renderAccount({ [START]: answer })

  await userEvent.click(await screen.findByRole('button', { name: 'Reconnect…' }))

  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(words))
  expect(host.openGitHub).not.toHaveBeenCalled()
})

test('the connection is ended only after a confirmation', async () => {
  const { asked, answers } = renderAccount({
    [END]: () => {
      answers[READ] = () => json(notConnected)
      return json(notConnected)
    },
  })
  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect…' }))
  const question = await screen.findByRole('alertdialog', { name: 'Disconnect GitHub?' })
  expect(
    within(question).getByText(/^Queuing, answering, approving and merging stop at once, until you connect again\./),
  ).toBeDefined()
  expect(asked).toEqual([READ])

  await userEvent.click(within(question).getByRole('button', { name: 'Disconnect' }))

  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(asked).toEqual([READ, END, READ])
  await waitFor(() => expect(document.activeElement).toBe(button('Connect…')))
})

/** Has every read after the first change wait for good. */
function holdReadsAfter(change: string, answers: Record<string, Answer>) {
  const answer = answers[change]
  answers[change] = () => {
    answers[READ] = () => new Promise(() => {})
    return answer()
  }
}

test('the browser opens before anything is read again', async () => {
  const { host, answers } = renderAccount()
  holdReadsAfter(START, answers)

  await userEvent.click(await screen.findByRole('button', { name: 'Reconnect…' }))

  await waitFor(() => expect(host.openGitHub).toHaveBeenCalledExactlyOnceWith(authorizeUrl))
})

test('an ended connection is shown as ended before anything is read again', async () => {
  const { answers } = renderAccount({ [END]: () => json(notConnected) })
  holdReadsAfter(END, answers)
  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect…' }))

  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect' }))

  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(buttons()).toEqual(['Connect…'])
  expect(document.activeElement).toBe(button('Connect…'))
})

test('cancelling the question sends nothing', async () => {
  const { asked } = renderAccount()
  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect…' }))

  await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))

  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(asked).toEqual([READ])
})

test('a refused end shows its words and keeps the question', async () => {
  renderAccount({ [END]: refusal })
  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect…' }))

  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect' }))

  const question = screen.getByRole('alertdialog')
  await waitFor(() => expect(within(question).getByRole('alert').textContent).toBe('This account is not allowed.'))
  expect(question.contains(document.activeElement)).toBe(true)
})

test('asking again to disconnect shows no refusal of the earlier attempt', async () => {
  renderAccount({ [END]: refusal })
  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect…' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect' }))
  await waitFor(() => expect(within(screen.getByRole('alertdialog')).getByRole('alert').textContent).not.toBe(''))
  await userEvent.click(button('Cancel'))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())

  await userEvent.click(button('Disconnect…'))

  expect(within(await screen.findByRole('alertdialog')).getByRole('alert').textContent).toBe('')
})

// A browser lets nothing outside an open modal dialog take the focus, and jsdom does.
test('the question is closed before the button that connects takes the focus', async () => {
  const { answers } = renderAccount({
    [END]: () => {
      answers[READ] = () => json(notConnected)
      return json(notConnected)
    },
  })
  const connect = await screen.findByRole('button', { name: 'Reconnect…' })
  const openAtFocus: boolean[] = []
  connect.addEventListener('focus', () => openAtFocus.push(document.querySelector('dialog[open]') !== null))
  await userEvent.click(button('Disconnect…'))

  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect' }))

  await waitFor(() => expect(document.activeElement).toBe(button('Connect…')))
  expect(openAtFocus[0]).toBe(false)
})

test('a failed first read says why and is tried again', async () => {
  const { answers } = renderAccount({ [READ]: noAnswer })
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The Factory cannot be reached.'))
  expect(buttons()).toEqual(['Try again'])
  answers[READ] = () => json(connected)

  await userEvent.click(button('Try again'))

  expect(await screen.findByRole('button', { name: 'Reconnect…' })).toBeDefined()
})
