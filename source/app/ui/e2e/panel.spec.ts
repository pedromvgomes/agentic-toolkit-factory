import { expect, type Page, test } from '@playwright/test'
import palette from '../../../brand/palette.json' with { type: 'json' }
import { answer, ownDaemon } from './daemon.ts'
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
  await expect(page.getByRole('tab')).toHaveText(['Needs you 18', 'Production', 'Activity'])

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

test('Activity lists what happened, dates an older event and scrolls in the panel', async ({ page }) => {
  await open(page, onMockData, '/panel.html')
  await page.getByRole('tab', { name: 'Activity' }).click()
  const body = page.getByRole('tabpanel')
  const rows = body.getByRole('listitem')

  await expect(rows).toHaveCount(9)
  await expect(rows.first()).toHaveText(
    '09:23 PR opened · Bump reusable lydite clearance from 2 to 4pedromvgomes/agentic-toolkit#466',
  )
  await expect(rows.nth(3)).toHaveText('08:00 Held overnight · 2 new entries during quiet hours')
  await expect(rows.last()).toHaveText(
    '12 Dec 09:20 Stopped · Report what the reviews costThe session was lost before it reported · pedromvgomes/agentic-toolkit',
  )
  expect(await body.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)
  expect(await body.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  await expect(page.getByRole('button', { name: 'Settings' })).toBeInViewport()

  const reference = page.getByRole('button', { name: 'pedromvgomes/agentic-toolkit#466' })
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

  const option = page.getByRole('button', { name: /^No, refuse the whole Feature \(recommended\):/ })
  await expect(option).toBeVisible()
  // A press on an option is ignored for 500 ms after the list moved.
  await page.waitForTimeout(600)
  await option.click()

  expect((await sent).postDataJSON()).toEqual({ option: 0 })
  await expect(page.getByRole('alert').filter({ hasText: 'Another question is open now.' })).toBeVisible()
})

const agtk = 'pedromvgomes/agentic-toolkit'
const dialogs = [
  {
    name: 'Queue',
    button: 'Queue: Declare a critical surface',
    says: 'Queuing it vouches for its body as it is now, which this panel does not show.',
    confirm: 'Queue',
    path: `backlog/${agtk}/391/queue`,
    sends: { bodyHash: `sha256:${'391b'.repeat(16)}` },
  },
  {
    name: 'Queue again',
    button: /^Queue again:/,
    arrivals: 3,
    says: 'Queuing it vouches for its body as it is now, which this panel does not show.',
    confirm: 'Queue',
    path: `backlog/${agtk}/394/queue`,
    sends: { bodyHash: `sha256:${'394b'.repeat(16)}` },
  },
  {
    name: 'Allow passes',
    button: /^Allow 2 more passes:/,
    says: '2 more review passes.',
    confirm: 'Allow passes',
    path: `backlog/${agtk}/389/queue`,
    sends: { bodyHash: `sha256:${'389b'.repeat(16)}`, passes: 2 },
  },
  {
    name: 'Merge',
    button: 'Merge: Copy the Initiative, Feature and Stub terms',
    says: 'Risk: low. Docs only',
    confirm: 'Merge',
    path: `pull-requests/${agtk}-factory/59/merge`,
    sends: { headCommit: '59e0f2'.repeat(7).slice(0, 40) },
  },
  {
    name: 'Review release',
    button: /^Review release:/,
    says: 'Releases source/toolkit v0.34.0.',
    confirm: 'Merge',
    path: `pull-requests/${agtk}/464/merge`,
    sends: { headCommit: '464f8a'.repeat(7).slice(0, 40), confirmed: true },
  },
  {
    name: 'Stop',
    button: 'Stop: Compute fan-in for Go declarations',
    says: 'Its work stops',
    confirm: 'Stop',
    path: 'executions/*/cancellation',
    sends: null,
  },
]

for (const { name, button, arrivals, says, confirm, path, sends } of dialogs) {
  test(`the dialog of ${name} takes Escape, and sends what it showed`, async ({ page, baseURL }, testInfo) => {
    // The mock's entry for it is one that arrives.
    if (arrivals) await ownDaemon(page, baseURL as string, Array(arrivals).fill('arrival'))
    let status = 409
    const sent: unknown[] = []
    await page.route(`**/api/v1/${path}`, (route) => {
      if (route.request().method() !== 'PUT') return route.continue()
      sent.push(route.request().postDataJSON())
      return route.fulfill({
        status,
        headers: { 'access-control-allow-origin': '*' },
        contentType: status < 400 ? 'application/json' : 'application/problem+json',
        body: JSON.stringify(status < 400 ? {} : { title: 'Conflict', detail: 'It has changed since.' }),
      })
    })
    await open(page, onMockData, '/panel.html')
    if (name === 'Stop') await page.getByRole('tab', { name: 'Production' }).click()
    const opener = page.getByRole('button', { name: button })
    const dialog = page.getByRole('alertdialog')

    await opener.click()
    await expect(dialog.getByText(says)).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
    expect(await page.evaluate(() => innerWidth - document.documentElement.clientWidth)).toBe(0)
    await page.evaluate(() => document.fonts.ready)
    const file = `panel-dialog-${name.toLowerCase().replaceAll(' ', '-')}-${testInfo.project.name}.png`
    await page.screenshot({ path: `${testInfo.config.rootDir}/../pictures/${file}`, animations: 'disabled' })
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(opener).toBeFocused()
    expect(sent).toEqual([])

    await opener.click()
    await expect(dialog.getByText(says)).toBeVisible()
    await dialog.getByRole('button', { name: confirm }).click()
    await expect(dialog.getByRole('alert')).toHaveText('It has changed since.')
    status = 200
    await dialog.getByRole('button', { name: confirm }).click()
    await expect(dialog).toBeHidden()
    await expect(opener).toBeFocused()
    expect(sent).toEqual([sends, sends])
  })
}

test('a link to GitHub in a dialog says there that it is not opened on mock data', async ({ page }) => {
  await open(page, onMockData, '/panel.html')
  await page.getByRole('button', { name: 'Queue: Declare a critical surface' }).click()
  const dialog = page.getByRole('alertdialog')

  await dialog.getByRole('button', { name: `${agtk}#391` }).click()

  await expect(dialog.getByRole('region', { name: /^Notifications/ }).getByText('On mock data, GitHub is not opened.')).toBeVisible()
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
    for (const [tab, name] of [
      ['Needs you 18', 'panel-needs-you'],
      ['Production', 'panel-production'],
      ['Activity', 'panel-activity'],
    ] as const) {
      test(`picture of ${name}`, async ({ page }, testInfo) => {
        await open(page, onMockData, '/panel.html')
        await expect(title(page)).toBeVisible()
        await expect(slots(page)).toHaveCount(3)
        await expect(page.getByRole('button', { name: /^Answer in the window/ })).toBeVisible()
        await page.getByRole('tab', { name: tab }).click()
        if (tab === 'Activity') await expect(page.getByRole('tabpanel').getByRole('listitem').first()).toBeVisible()
        await page.mouse.move(0, 0)
        await page.evaluate(() => document.fonts.ready)

        const file = `${testInfo.config.rootDir}/../pictures/${name}-${colorScheme}-${testInfo.project.name}.png`
        await page.screenshot({ path: file, animations: 'disabled' })
      })
    }
  })
}
