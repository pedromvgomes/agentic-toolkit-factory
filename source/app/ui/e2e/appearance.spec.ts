import { expect, type Page, test } from '@playwright/test'
import palette from '../../../brand/palette.json' with { type: 'json' }
import { open } from './open.ts'
import { channels, distance, paintedAt, paintedIn, textColour } from './pixel.ts'

/** Passes when the colour read is within one step of the palette's in every channel. */
async function expectColour(read: () => Promise<number[]>, hex: string) {
  await expect
    .poll(async () => distance(await read(), channels(hex)), { message: `painted ${hex}` })
    .toBeLessThanOrEqual(1)
}

// A point of the empty part of a screen.
const pageColour = (page: Page) => () => paintedAt(page, 800, 600)

const cases = [
  { appearance: 'system', system: 'light', shows: 'light' },
  { appearance: 'system', system: 'dark', shows: 'dark' },
  { appearance: 'light', system: 'light', shows: 'light' },
  { appearance: 'light', system: 'dark', shows: 'light' },
  { appearance: 'dark', system: 'dark', shows: 'dark' },
  { appearance: 'dark', system: 'light', shows: 'dark' },
] as const

for (const { appearance, system, shows } of cases) {
  test.describe(`appearance ${appearance} on a ${system} system`, () => {
    test.use({ colorScheme: system })

    test(`paints the window in the ${shows} colours`, async ({ page }) => {
      await open(page, { 'factory.signedIn': 'true', 'factory.appearance': appearance }, '/#/floor')
      const current = page.getByRole('link', { name: 'Floor' })
      await expect(current).toHaveAttribute('aria-current', 'page')

      await expectColour(pageColour(page), palette.page[shows])
      await expectColour(() => paintedAt(page, 4, 4), palette.greySidebar[shows])
      await expectColour(() => paintedIn(page, current), palette.selected[shows])
    })

    test(`paints the orange button the same, in the ${shows} appearance`, async ({ page }) => {
      await open(page, { 'factory.appearance': appearance })
      const button = page.getByRole('button', { name: 'Sign in with Google' })

      // The panel around it shows that the appearance is the expected one.
      await expectColour(pageColour(page), palette.panel[shows])
      await expectColour(() => paintedIn(page, button), palette.orange.light)
      await expectColour(() => textColour(button), palette.page.light)
    })
  })
}

test('"Same as the Mac" follows the system while the page is open', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await open(page, { 'factory.signedIn': 'true' }, '/#/floor')
  await expectColour(pageColour(page), palette.page.light)

  await page.emulateMedia({ colorScheme: 'dark' })
  await expectColour(pageColour(page), palette.page.dark)

  await page.emulateMedia({ colorScheme: 'light' })
  await expectColour(pageColour(page), palette.page.light)
})

for (const address of ['/', '/panel.html']) {
  for (const system of ['light', 'dark'] as const) {
    test(`${address} has the ${system} page colour before the script has run`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: system })
      await page.route(/\.(js|tsx)(\?|$)/, (route) => route.abort())
      await page.goto(address)
      await expect(page.locator('#root')).toBeEmpty()

      await expectColour(pageColour(page), palette.page[system])
    })
  }
}
