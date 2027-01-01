import { expect, type Page, test } from '@playwright/test'
import type { MockChange } from '../src/host/host.ts'
import { answer, connections, ownDaemon } from './daemon.ts'
import { open, type Stored } from './open.ts'

// The pictures are for a person to compare with the mockups. Nothing compares them by itself, because
// fonts draw differently between machines.

const onMockData: Stored = { 'factory.mockData': 'true' }
const narrowed: Stored = {
  ...onMockData,
  'factory.repositories.mock': '["pedromvgomes/agentic-toolkit-factory","pedromvgomes/agentic-driver"]',
}
const narrowedToOne: Stored = {
  ...onMockData,
  'factory.repositories.mock': '["pedromvgomes/agentic-toolkit-factory"]',
}
const signedIn: Stored = { 'factory.signedIn': 'true' }

const floorTitle = (page: Page, name: string | RegExp) => page.getByRole('heading', { level: 1, name })

/** Waits for the floor's heading and for words of its other reads. */
async function floorShows(page: Page, title: string | RegExp, ...words: (string | RegExp)[]) {
  await expect(floorTitle(page, title)).toBeVisible()
  for (const said of words) await expect(page.getByRole('main').getByText(said)).toBeVisible()
}

const githubSays = (page: Page, words: string | RegExp) => expect(page.getByRole('main').getByText(words)).toBeVisible()

interface Picture {
  name: string
  stored: Stored
  address: string
  /** The answer that takes the place of the mock daemon's connection. */
  connection?: object
  /** The changes to the mock data, made to a daemon of the picture's own. */
  changes?: MockChange[]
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
    name: 'floor',
    stored: onMockData,
    address: '/#/floor',
    arrange: (page) => floorShows(page, '18 things need you', '1 publishes a release', 'Task 3 of 5', /slot free\./),
  },
  {
    name: 'floor-narrowed',
    stored: narrowedToOne,
    address: '/#/floor',
    arrange: (page) =>
      floorShows(page, '5 things need you here', '1 is high risk', /^Nothing runs in/, /^2 items run in/),
  },
  {
    name: 'floor-nothing-waiting',
    stored: onMockData,
    address: '/#/floor',
    changes: ['clearance'],
    arrange: (page) => floorShows(page, 'Nothing needs you', /merged today$/, 'Task 3 of 5', /findings that reviews/),
  },
  {
    name: 'floor-offline',
    stored: onMockData,
    address: '/#/floor',
    changes: ['outage'],
    arrange: (page) =>
      floorShows(page, /^18 things needed you at/, '1 publishes a release', 'Task 3 of 5', /^Runs go on/),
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

    for (const { name, stored, address, connection, changes, arrange } of pictures) {
      test(`picture of ${name}`, async ({ page, baseURL }, testInfo) => {
        if (changes) await ownDaemon(page, baseURL as string, changes)
        if (connection) await answer(page, 'GET', 'github/connection', 200, connection)
        await open(page, stored, address)
        // The sidebar has its counts and its foot by then.
        if (stored['factory.mockData']) {
          await expect(page.getByRole('button', { name: /^(Up to date|GitHub is not answering)/ })).toBeVisible()
        }
        await arrange(page)
        await page.evaluate(() => document.fonts.ready)

        // `rootDir` is the folder of the tests.
        const file = `${testInfo.config.rootDir}/../pictures/${name}-${colorScheme}-${testInfo.project.name}.png`
        await page.screenshot({ path: file, animations: 'disabled' })
      })
    }
  })
}
