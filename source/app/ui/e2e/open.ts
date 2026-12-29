import type { Page } from '@playwright/test'

/** What the browser stand-in keeps in `localStorage`. */
export interface Stored {
  'factory.mockData'?: 'true' | 'false'
  'factory.appearance'?: 'system' | 'light' | 'dark'
  'factory.signedIn'?: 'true'
  'factory.repositories.mock'?: string
}

/** Loads the page at an address with the stand-in holding `stored`. */
export async function open(page: Page, stored: Stored = {}, address = '/') {
  await page.goto(address)
  await page.evaluate((entries) => {
    for (const [key, value] of entries) localStorage.setItem(key, value)
  }, Object.entries(stored))
  await page.reload()
}
