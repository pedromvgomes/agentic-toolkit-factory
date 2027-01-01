import { expect, type Page, test } from '@playwright/test'
import { open } from './open.ts'

const signInButton = (page: Page) => page.getByRole('button', { name: 'Sign in with Google' })
const mockDataLabel = (page: Page) => page.getByRole('button', { name: 'Mock data', exact: true })
const mockDataSwitch = (page: Page) => page.getByRole('switch', { name: 'Use mock data' })
const tryMockData = (page: Page) => page.getByRole('button', { name: 'Try it with mock data' })
// A segment's radio is hidden under its label, which is what a pointer clicks.
const appearanceSegment = (page: Page, name: string) =>
  page.getByRole('radiogroup', { name: 'Light or dark' }).getByText(name, { exact: true })
const title = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })

test('the first start leads through mock data to Settings and back', async ({ page }) => {
  await page.goto('/')
  await expect(signInButton(page)).toBeVisible()

  await tryMockData(page).click()
  await expect(title(page, '18 things need you')).toBeVisible()
  await expect(mockDataLabel(page)).toBeVisible()

  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(title(page, 'Settings')).toBeVisible()
  await expect(mockDataSwitch(page)).toBeChecked()

  await mockDataSwitch(page).click()
  await expect(signInButton(page)).toBeVisible()
  await expect(mockDataLabel(page)).toBeHidden()
})

test('the appearance and mock data are kept over a reload', async ({ page }) => {
  await page.goto('/')
  await tryMockData(page).click()
  await page.getByRole('link', { name: 'Settings' }).click()
  await appearanceSegment(page, 'Dark').click()
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked()

  await page.reload()

  await expect(mockDataLabel(page)).toBeVisible()
  await expect(mockDataSwitch(page)).toBeChecked()
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked()
  await expect(page.locator('.factory-root')).toHaveAttribute('data-vpg-mode', 'dark')
})

test('the page asks no address but its own, and the mock daemon on mock data', async ({ context, page, baseURL }) => {
  const asked: string[] = []
  context.on('request', (request) => asked.push(request.url()))
  page.on('websocket', (socket) => asked.push(socket.url()))

  await page.goto('/')
  await signInButton(page).click()
  await expect(page.getByRole('alert')).toHaveText('Signing in works only in the Mac app.')

  const beforeMockData = asked.length
  await tryMockData(page).click()
  const entries = page.getByRole('navigation', { name: 'Main' }).getByRole('link')
  await expect(entries).toHaveCount(13)
  for (const entry of await entries.all()) {
    await entry.click()
    await expect(entry).toHaveAttribute('aria-current', 'page')
  }
  for (const name of ['Dark', 'Light', 'Same as the Mac']) await appearanceSegment(page, name).click()
  await mockDataLabel(page).click()
  const afterMockData = asked.length
  await page.getByRole('button', { name: 'Use the real Factory' }).click()
  await expect(signInButton(page)).toBeVisible()

  await open(page, { 'factory.signedIn': 'true' }, '/#/no-such-screen')
  await page.getByRole('main').getByRole('link', { name: 'Floor' }).click()
  await expect(title(page, 'Floor')).toBeVisible()
  await page.waitForLoadState('networkidle')

  const origin = new URL(baseURL as string).origin
  expect(asked).not.toHaveLength(0)
  // A `data:` address carries its own content, so nothing is asked for it.
  const foreign = (urls: string[]) =>
    urls.filter((url) => !url.startsWith('data:') && new URL(url).origin !== origin)
  expect(foreign([...asked.slice(0, beforeMockData), ...asked.slice(afterMockData)])).toEqual([])
  const onMockData = foreign(asked.slice(beforeMockData, afterMockData))
  expect(onMockData).not.toHaveLength(0)
  expect(onMockData.filter((url) => new URL(url).origin !== 'http://127.0.0.1:4710')).toEqual([])
})
