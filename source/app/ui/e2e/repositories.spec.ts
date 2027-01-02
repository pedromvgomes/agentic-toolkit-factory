import { expect, type Page, test } from '@playwright/test'
import { answer } from './daemon.ts'
import { open } from './open.ts'

const control = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const counts = (page: Page) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /needs? you$/ })

const ofAll = [
  'New work, 1 needs you',
  'Detailing, 5 need you',
  'Backlog, 3 need you',
  'Stopped items, 2 need you',
  'Pull requests, 3 need you',
  'Merge, 4 need you',
]
const ofTwo = ['New work, 1 needs you', 'Pull requests, 1 needs you', 'Merge, 3 need you']

async function expectCounts(page: Page, names: string[]) {
  await expect
    .poll(async () => Promise.all((await counts(page).all()).map((link) => link.getAttribute('aria-label'))))
    .toEqual(names)
}

test('two of three repositories narrow the counts, and "Show all" brings them back', async ({ page }) => {
  await open(page, { 'factory.mockData': 'true' }, '/#/floor')
  await expectCounts(page, ofAll)

  await control(page, 'All repositories').click()
  await page.getByRole('checkbox', { name: 'agentic-toolkit, 13 need you' }).click()

  await expect(control(page, '2 of 3 repositories')).toBeVisible()
  await expect(page.getByText('13 more need you elsewhere')).toBeVisible()
  await expectCounts(page, ofTwo)

  await page.keyboard.press('Escape')
  await page.locator('.sidebar').getByRole('button', { name: 'Show all' }).click()

  await expect(control(page, 'All repositories')).toBeVisible()
  await expectCounts(page, ofAll)
})

test('the choice is kept over a reload, and for its own mode only', async ({ page }) => {
  await open(page, { 'factory.mockData': 'true', 'factory.signedIn': 'true' }, '/#/floor')
  await control(page, 'All repositories').click()
  await page.getByRole('checkbox', { name: 'agentic-toolkit, 13 need you' }).click()
  await expect(control(page, '2 of 3 repositories')).toBeVisible()

  await page.reload()
  await expect(control(page, '2 of 3 repositories')).toBeVisible()
  await expectCounts(page, ofTwo)

  await open(page, { 'factory.mockData': 'false' }, '/#/floor')
  await expect(control(page, 'All repositories')).toBeVisible()

  await open(page, { 'factory.mockData': 'true' }, '/#/floor')
  await expect(control(page, '2 of 3 repositories')).toBeVisible()
})

test('a refused change says why and keeps its dialog', async ({ page }) => {
  await answer(page, 'PUT', 'repositories/pedromvgomes/agentic-driver', 503, {
    title: 'Service Unavailable',
    status: 503,
    code: 'github_unreachable',
    detail: 'GitHub is not answering',
  })
  await open(page, { 'factory.mockData': 'true' }, '/#/repositories')
  await page.getByRole('button', { name: 'Change agentic-driver…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Change agentic-driver' })
  await dialog.getByRole('radio', { name: 'Runs queued work' }).click()

  await dialog.getByRole('button', { name: 'Save' }).click()

  await expect(
    dialog.getByText('GitHub is not answering, so nothing was changed. Try again later.'),
  ).toBeVisible()
  await expect(dialog.getByRole('radio', { name: 'Runs queued work' })).toBeChecked()
})

test('a dialog leaves the window behind it as wide as it was', async ({ page }) => {
  await open(page, { 'factory.mockData': 'true' }, '/#/repositories')
  await control(page, 'Add a repository…').click()
  await expect(page.getByRole('dialog')).toBeVisible()

  // A headless browser draws no scrollbar, so the room kept for one shows only in the style.
  await expect(page.locator('html')).toHaveCSS('scrollbar-gutter', 'auto')
})
