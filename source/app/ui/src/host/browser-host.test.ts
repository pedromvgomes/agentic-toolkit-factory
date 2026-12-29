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

test('a browser has no daemon to connect to', async () => {
  expect(await browserHost().connection()).toBeNull()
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
