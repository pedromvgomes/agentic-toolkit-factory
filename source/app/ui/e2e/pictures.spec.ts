import { expect, type Page, test } from '@playwright/test'
import { open, type Stored } from './open.ts'

// The pictures are for a person to compare with the mockups. Nothing compares them by itself, because
// fonts draw differently between machines.

const onMockData: Stored = { 'factory.mockData': 'true' }
const signedIn: Stored = { 'factory.signedIn': 'true' }

const floorTitle = (page: Page) => page.getByRole('heading', { level: 1, name: 'Floor' })

const pictures: { name: string; stored: Stored; address: string; arrange: (page: Page) => Promise<void> }[] = [
  {
    name: 'sign-in',
    stored: {},
    address: '/',
    arrange: (page) => expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible(),
  },
  {
    name: 'floor-mock-data',
    stored: onMockData,
    address: '/#/floor',
    arrange: (page) => expect(floorTitle(page)).toBeVisible(),
  },
  {
    name: 'floor-signed-in',
    stored: signedIn,
    address: '/#/floor',
    arrange: (page) => expect(floorTitle(page)).toBeVisible(),
  },
  {
    name: 'mock-data-panel',
    stored: onMockData,
    address: '/#/floor',
    arrange: async (page) => {
      await page.getByRole('button', { name: 'Mock data', exact: true }).click()
      await expect(page.getByRole('dialog', { name: 'Mock data' })).toBeVisible()
    },
  },
  {
    name: 'settings',
    stored: onMockData,
    address: '/#/settings',
    arrange: (page) => expect(page.getByRole('switch', { name: 'Use mock data' })).toBeVisible(),
  },
]

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme })

    for (const { name, stored, address, arrange } of pictures) {
      test(`picture of ${name}`, async ({ page }, testInfo) => {
        await open(page, stored, address)
        await arrange(page)
        await page.evaluate(() => document.fonts.ready)

        // `rootDir` is the folder of the tests.
        const file = `${testInfo.config.rootDir}/../pictures/${name}-${colorScheme}-${testInfo.project.name}.png`
        await page.screenshot({ path: file, animations: 'disabled' })
      })
    }
  })
}
