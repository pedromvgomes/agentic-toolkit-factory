import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ApiProvider } from '../../api/provider.tsx'
import { browserHost, type Host } from '../../host/index.ts'
import { Notifications } from './notifications.tsx'

const address = 'http://127.0.0.1:5000'
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': status < 400 ? 'application/json' : 'application/problem+json' },
  })

/** A daemon that keeps the settings, and answers `refused` to every change while it is set. */
function daemon() {
  const state = {
    refused: false,
    sent: [] as [method: string, path: string, body: unknown][],
    settings: {
      kinds: [{ kind: 'ready_to_merge', label: 'Ready to merge', enabled: false }],
      quietHours: { from: '22:00', to: '08:00', timeZone: 'Europe/Lisbon' } as object | undefined,
    },
  }
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    const path = request.url.replace(`${address}/api/v1/notifications/`, '')
    if (request.method === 'GET') return json(state.settings)
    const text = await request.text()
    const body = text ? JSON.parse(text) : undefined
    state.sent.push([request.method, path, body])
    if (state.refused) return json({ title: 'No', status: 500, detail: 'It was not saved.' }, 500)
    if (path === 'quiet-hours') state.settings.quietHours = body
    else state.settings.kinds[0].enabled = body.enabled
    return request.method === 'DELETE' ? new Response(null, { status: 204 }) : json(state.settings)
  })
  const host: Host = { ...browserHost(), connection: async () => ({ address }) }
  render(
    <ApiProvider host={host} fetch={fetch}>
      <Notifications />
    </ApiProvider>,
  )
  return state
}

const toggle = (name: string) => screen.findByRole<HTMLInputElement>('switch', { name })
const field = (end: 'from' | 'to') => screen.getByRole<HTMLInputElement>('textbox', { name: `Quiet hours ${end}` })
const announced = () =>
  screen
    .getAllByRole('alert')
    .map((element) => element.textContent)
    .join('')

test('a kind is turned on and off by its switch', async () => {
  const { sent } = daemon()
  const kind = await toggle('Ready to merge')
  expect(kind.checked).toBe(false)

  await userEvent.click(kind)

  await expect.poll(() => kind.checked).toBe(true)
  expect(sent).toEqual([['PUT', 'kinds/ready_to_merge', { enabled: true }]])
})

test('quiet hours are turned off, and on again in the time zone of this computer', async () => {
  const { sent } = daemon()
  const quiet = await toggle('Quiet hours')

  await userEvent.click(quiet)
  await expect.poll(() => quiet.checked).toBe(false)
  expect(screen.queryByRole('textbox')).toBeNull()

  await userEvent.click(quiet)
  await expect.poll(() => quiet.checked).toBe(true)
  expect(screen.queryByText(/Times are in/)).toBeNull()

  expect(sent).toEqual([
    ['DELETE', 'quiet-hours', undefined],
    ['PUT', 'quiet-hours', { from: '22:00', to: '08:00', timeZone: zone }],
  ])
})

test('a time is saved when its field is left or Enter is pressed, in the saved time zone, which is named', async () => {
  // A zone for this computer that is not the saved one, wherever the tests run.
  vi.stubEnv('TZ', 'Asia/Tokyo')
  onTestFinished(() => void vi.unstubAllEnvs())
  const { sent } = daemon()
  await toggle('Quiet hours')
  expect(screen.getByText(/Times are in/).textContent).toBe('One summary follows when they end. Times are in Europe/Lisbon')

  await userEvent.click(field('from'))
  await userEvent.tab()
  expect(sent).toEqual([])

  await userEvent.clear(field('from'))
  await userEvent.type(field('from'), '23:30')
  expect(sent).toEqual([])
  await userEvent.tab()
  await userEvent.clear(field('to'))
  await userEvent.type(field('to'), '07:15{Enter}')

  await expect.poll(() => sent.length).toBe(2)
  expect(sent[1]).toEqual(['PUT', 'quiet-hours', { from: '23:30', to: '07:15', timeZone: 'Europe/Lisbon' }])
})

test('a time that is not hours and minutes is not sent', async () => {
  const { sent } = daemon()
  await toggle('Quiet hours')

  await userEvent.clear(field('from'))
  await userEvent.type(field('from'), '25:00{Enter}')

  expect(announced()).toBe('Write each time as hours and minutes, such as 22:00.')
  expect(field('from').getAttribute('aria-invalid')).toBe('true')
  expect(sent).toEqual([])
})

test('turning quiet hours off and on drops a time that was not saved, and what was said about it', async () => {
  daemon()
  const quiet = await toggle('Quiet hours')
  await userEvent.clear(field('from'))
  await userEvent.type(field('from'), '25:00{Enter}')

  await userEvent.click(quiet)
  await expect.poll(() => quiet.checked).toBe(false)
  expect(announced()).toBe('')

  await userEvent.click(quiet)
  await expect.poll(() => quiet.checked).toBe(true)
  expect(field('from').value).toBe('22:00')
})

test('a change that is refused is announced, and the switch stays as saved', async () => {
  const state = daemon()
  const kind = await toggle('Ready to merge')
  state.refused = true

  await userEvent.click(kind)

  await expect.poll(announced).toBe('It was not saved.')
  expect(kind.checked).toBe(false)
})
