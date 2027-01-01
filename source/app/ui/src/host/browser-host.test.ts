import { afterEach, expect, test, vi } from 'vitest'
import { browserHost } from './browser-host.ts'

afterEach(() => localStorage.clear())

test('the first start is on the real Factory, signed out, looking like the computer', async () => {
  expect(await browserHost().readState()).toEqual({
    mockData: false,
    signedIn: false,
    appearance: 'system',
    openAtLogin: false,
    versions: { app: 'dev', daemon: 'dev' },
    repositories: null,
  })
})

test('opening at login is kept, and loads nothing again', async () => {
  const reload = vi.fn()
  const host = browserHost(reload)

  await host.setOpenAtLogin(true)
  expect(await browserHost().readState()).toMatchObject({ openAtLogin: true })

  await host.setOpenAtLogin(false)
  expect(await browserHost().readState()).toMatchObject({ openAtLogin: false })
  expect(reload).not.toHaveBeenCalled()
})

test('a browser calls the mock daemon without a credential on mock data, and has no other', async () => {
  expect(await browserHost().connection()).toBeNull()

  await browserHost(() => {}).setMockData(true)

  expect(await browserHost().connection()).toEqual({ address: 'http://127.0.0.1:4710' })
})

test('a browser has no update, and says that it cannot look for one', async () => {
  const host = browserHost()

  expect(await host.updateState()).toEqual({ state: 'none' })
  await expect(host.checkForUpdate()).rejects.toThrow(new Error('Updates work only in the Mac app.'))
})

test('mock data and the appearance are kept', async () => {
  const host = browserHost(() => {})
  await host.setMockData(true)
  await host.setAppearance('dark')

  expect(await browserHost().readState()).toMatchObject({ mockData: true, appearance: 'dark' })

  await host.setMockData(false)

  expect(await browserHost().readState()).toMatchObject({ mockData: false })
})

test('the page is loaded again after a change of mock data, and not of appearance', async () => {
  const reload = vi.fn()
  const host = browserHost(reload)

  await host.setAppearance('light')
  expect(reload).not.toHaveBeenCalled()

  await host.setMockData(true)
  expect(reload).toHaveBeenCalledOnce()
})

test('signing in fails and leaves nobody signed in', async () => {
  const host = browserHost()

  await expect(host.signIn()).rejects.toThrow(new Error('Signing in works only in the Mac app.'))
  expect((await host.readState()).signedIn).toBe(false)
})

test('somebody is signed in when a browser test says so', async () => {
  localStorage.setItem('factory.signedIn', 'true')

  expect((await browserHost().readState()).signedIn).toBe(true)
})

test('each mode keeps its own choice of repositories, and loads nothing again', async () => {
  const reload = vi.fn()
  const host = browserHost(reload)
  await host.setRepositories(['a/one'], false)
  await host.setMockData(true)
  reload.mockClear()

  expect((await host.readState()).repositories).toBeNull()
  await host.setRepositories(['a/two', 'a/three'], true)
  expect((await browserHost().readState()).repositories).toEqual(['a/two', 'a/three'])
  await host.setRepositories(null, true)
  expect((await host.readState()).repositories).toBeNull()
  expect(localStorage.getItem('factory.repositories.mock')).toBeNull()
  expect(reload).not.toHaveBeenCalled()

  await host.setMockData(false)
  expect((await host.readState()).repositories).toEqual(['a/one'])
})

test('a choice is kept for the mode it names, whichever mode is on', async () => {
  const host = browserHost(() => {})
  await host.setMockData(true)

  await host.setRepositories(['a/one'], false)

  expect((await host.readState()).repositories).toBeNull()
  await host.setMockData(false)
  expect((await host.readState()).repositories).toEqual(['a/one'])
})

test('an address on GitHub opens in a new tab that cannot reach the page', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)

  expect(await browserHost().openGitHub('https://github.com/a/b')).toBe(true)

  expect(open.mock.calls).toEqual([['https://github.com/a/b', '_blank', 'noopener']])
  open.mockRestore()
})

test('on mock data GitHub is not opened', async () => {
  const open = vi.spyOn(window, 'open')
  const host = browserHost(() => {})
  await host.setMockData(true)

  expect(await host.openGitHub('https://github.com/a/b')).toBe(false)

  expect(open).not.toHaveBeenCalled()
  open.mockRestore()
})

test.each(['https://github.com.example.com/a', 'https://someone@github.com/a', 'http://github.com/a'])(
  '%s is refused',
  async (address) => {
    const open = vi.spyOn(window, 'open')

    await expect(browserHost().openGitHub(address)).rejects.toThrow('Only an address on https://github.com/ is opened.')

    expect(open).not.toHaveBeenCalled()
    open.mockRestore()
  },
)

test('a change to the mock inbox goes to the daemon’s route, on mock data only', async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetch)

  await expect(browserHost().changeMockInbox('arrival')).rejects.toThrow('The Factory cannot be reached.')
  expect(fetch).not.toHaveBeenCalled()

  const host = browserHost(() => {})
  await host.setMockData(true)
  await host.changeMockInbox('arrival')

  expect(fetch.mock.calls).toEqual([['http://127.0.0.1:4710/daemon/v1/mock/arrival', { method: 'POST', headers: {} }]])
  vi.unstubAllGlobals()
})

test('a browser has no window or panel of the app, and asking for one does nothing', async () => {
  const open = vi.spyOn(window, 'open')
  const host = browserHost()
  const address = window.location.href

  await host.openScreen('/merge')
  await host.hidePanel()

  expect(open).not.toHaveBeenCalled()
  expect(window.location.href).toBe(address)
  open.mockRestore()
})
