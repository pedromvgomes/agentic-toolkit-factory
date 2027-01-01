import { expect, type Page, test } from '@playwright/test'
import palette from '../../../brand/palette.json' with { type: 'json' }
import { answer } from './daemon.ts'
import { open, type Stored } from './open.ts'
import { channels, distance, paintedAt } from './pixel.ts'

// The panel's size, and a time at which the mock data's Executions have run for known lengths.
test.use({ viewport: { width: 440, height: 640 }, timezoneId: 'UTC' })
test.beforeEach(({ page }) => page.clock.setFixedTime('2026-12-14T09:26:00Z'))

const onMockData: Stored = { 'factory.mockData': 'true' }
const title = (page: Page) => page.getByRole('heading', { level: 1, name: '18 things need you' })
const slots = (page: Page) => page.getByRole('list', { name: 'Slots' }).getByRole('listitem')

test('the panel on mock data holds the slots, what needs the maintainer and production', async ({ page }) => {
  await open(page, onMockData, '/panel.html')

  await expect(title(page)).toBeVisible()
  await expect(page.getByText('In all 3 repositories')).toBeVisible()
  await expect(slots(page)).toHaveText([
    '#407 Compute fan-in for Go declarations2/5 tasks · 54 min',
    '#448 Merge settings env per variable4/4 tasks · 1 h',
    'Free2 queued',
  ])
  await expect(page.getByText('Up to date, 09:26')).toBeVisible()
  await expect(page.getByRole('tab')).toHaveText(['Needs you 18', 'Production'])

  await page.getByRole('tab', { name: 'Needs you 18' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'Production' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { name: 'Running · 2 of 3' })).toBeVisible()
  await expect(page.getByText('Queued · waits while Codex is paused')).toBeVisible()
  await expect(page.getByText('Queued · nothing holds it')).toBeVisible()
})

test('only the body scrolls, and nothing is wider than the panel', async ({ page }) => {
  await open(page, onMockData, '/panel.html')
  await expect(title(page)).toBeVisible()
  const body = page.getByRole('tabpanel')

  expect(await body.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)
  expect(await body.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  expect(
    await page.evaluate(() => [
      document.documentElement.scrollWidth - innerWidth,
      document.documentElement.scrollHeight - innerHeight,
    ]),
  ).toEqual([0, 0])
  await expect(page.getByRole('button', { name: 'Settings' })).toBeInViewport()
})

test('a link to GitHub says that it is not opened on mock data', async ({ page }) => {
  await open(page, onMockData, '/panel.html')

  const reference = page.getByRole('button', { name: 'pedromvgomes/agentic-toolkit#358' })
  await expect(reference).not.toHaveAttribute('href')
  await reference.click()

  await expect(page.getByRole('region', { name: /^Notifications/ }).getByText('On mock data, GitHub is not opened.')).toBeVisible()
})

// The request is answered here, so that the mock data the other tests share stays as it is.
test('one press answers a choice question, and a refusal shows beside it', async ({ page }) => {
  const path = 'executions/exec-358/questions/q-358-1/answer'
  await answer(page, 'PUT', path, 409, { title: 'Conflict', detail: 'Another question is open now.' })
  await open(page, onMockData, '/panel.html')
  const sent = page.waitForRequest((request) => request.method() === 'PUT' && request.url().endsWith(path))

  await page.getByRole('button', { name: /^No, refuse the whole Feature \(recommended\):/ }).click()

  expect((await sent).postDataJSON()).toEqual({ option: 0 })
  await expect(page.getByRole('alert').filter({ hasText: 'Another question is open now.' })).toBeVisible()
})

test('signed out, the panel offers to open Factory only', async ({ page }) => {
  await open(page, {}, '/panel.html')

  await expect(page.getByText('You are not signed in.')).toBeVisible()
  await expect(page.getByRole('button')).toHaveText(['Open Factory'])
})

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme })

    test(`the panel is painted in the ${colorScheme} page colour, opaque`, async ({ page }) => {
      await open(page, {}, '/panel.html')
      await expect(page.getByRole('button', { name: 'Open Factory' })).toBeVisible()

      await expect
        .poll(async () => distance(await paintedAt(page, 430, 630), channels(palette.page[colorScheme])))
        .toBeLessThanOrEqual(1)
    })

    // Pictures for a person to compare with the mockups, as `pictures.spec.ts` takes them of the window.
    for (const tab of ['Needs you 18', 'Production']) {
      const name = `panel-${tab === 'Production' ? 'production' : 'needs-you'}`
      test(`picture of ${name}`, async ({ page }, testInfo) => {
        await open(page, onMockData, '/panel.html')
        await expect(title(page)).toBeVisible()
        await expect(slots(page)).toHaveCount(3)
        await expect(page.getByRole('button', { name: /^Answer in the window/ })).toBeVisible()
        await page.getByRole('tab', { name: tab }).click()
        await page.mouse.move(0, 0)
        await page.evaluate(() => document.fonts.ready)

        const file = `${testInfo.config.rootDir}/../pictures/${name}-${colorScheme}-${testInfo.project.name}.png`
        await page.screenshot({ path: file, animations: 'disabled' })
      })
    }
  })
}
