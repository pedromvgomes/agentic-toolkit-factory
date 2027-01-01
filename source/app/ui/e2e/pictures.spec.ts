import { expect, type Page, test } from '@playwright/test'
import { answer, connections } from './daemon.ts'
import { open, type Stored } from './open.ts'

// The pictures are for a person to compare with the mockups. Nothing compares them by itself, because
// fonts draw differently between machines.

const onMockData: Stored = { 'factory.mockData': 'true' }
const narrowed: Stored = {
  ...onMockData,
  'factory.repositories.mock': '["pedromvgomes/agentic-toolkit-factory","pedromvgomes/agentic-driver"]',
}
const signedIn: Stored = { 'factory.signedIn': 'true' }

const floorTitle = (page: Page) => page.getByRole('heading', { level: 1, name: 'Floor' })

const githubSays = (page: Page, words: string | RegExp) => expect(page.getByRole('main').getByText(words)).toBeVisible()

interface Picture {
  name: string
  stored: Stored
  address: string
  /** The answer that takes the place of the mock daemon's connection. */
  connection?: object
  arrange: (page: Page) => Promise<void>
}

const pictures: Picture[] = [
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
    arrange: (page) => expect(page.getByRole('button', { name: /^The Factory cannot be reached/ })).toBeVisible(),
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
    name: 'choose-repositories',
    stored: narrowed,
    address: '/#/floor',
    arrange: async (page) => {
      await page.getByRole('button', { name: '2 of 3 repositories' }).click()
      await expect(page.getByRole('dialog', { name: 'Choose repositories' })).toBeVisible()
    },
  },
  {
    name: 'narrowed-sidebar',
    stored: narrowed,
    address: '/#/floor',
    arrange: (page) => expect(page.getByText('13 more need you elsewhere')).toBeVisible(),
  },
  {
    name: 'repositories',
    stored: onMockData,
    address: '/#/repositories',
    arrange: (page) => expect(page.getByRole('table')).toBeVisible(),
  },
  {
    name: 'add-repository',
    stored: onMockData,
    address: '/#/repositories',
    arrange: async (page) => {
      await page.getByRole('button', { name: 'Add a repository…' }).click()
      await expect(page.getByRole('radio', { name: 'hatua' })).toBeVisible()
    },
  },
  {
    name: 'change-repository',
    stored: onMockData,
    address: '/#/repositories',
    arrange: async (page) => {
      await page.getByRole('button', { name: 'Change agentic-driver…' }).click()
      await expect(page.getByRole('dialog', { name: 'Change agentic-driver' })).toBeVisible()
    },
  },
  {
    name: 'settings',
    stored: onMockData,
    address: '/#/settings',
    arrange: async (page) => {
      await githubSays(page, /^Acting as pedromvgomes\./)
      await expect(page.getByRole('switch', { name: 'Quiet hours' })).toBeChecked()
    },
  },
  {
    name: 'settings-expired',
    stored: onMockData,
    address: '/#/settings',
    connection: connections.expired,
    arrange: (page) => githubSays(page, /^The connection as pedromvgomes has expired\./),
  },
  {
    name: 'settings-not-connected',
    stored: onMockData,
    address: '/#/settings',
    connection: connections.not_connected,
    arrange: (page) => githubSays(page, /^Not connected\./),
  },
]

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme })

    for (const { name, stored, address, connection, arrange } of pictures) {
      test(`picture of ${name}`, async ({ page }, testInfo) => {
        if (connection) await answer(page, 'GET', 'github/connection', 200, connection)
        await open(page, stored, address)
        // The sidebar has its counts and its foot by then.
        if (stored['factory.mockData']) await expect(page.getByRole('button', { name: /^Up to date/ })).toBeVisible()
        await arrange(page)
        await page.evaluate(() => document.fonts.ready)

        // `rootDir` is the folder of the tests.
        const file = `${testInfo.config.rootDir}/../pictures/${name}-${colorScheme}-${testInfo.project.name}.png`
        await page.screenshot({ path: file, animations: 'disabled' })
      })
    }
  })
}
