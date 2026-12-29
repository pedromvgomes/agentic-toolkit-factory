import type { Page } from '@playwright/test'

/** Answers one method and address of the API in the mock daemon's place, which has no such case. */
export async function answer(page: Page, method: string, path: string, status: number, body: object) {
  await page.route(`http://127.0.0.1:4710/api/v1/${path}`, (route) =>
    route.request().method() === method
      ? route.fulfill({
          status,
          headers: { 'access-control-allow-origin': '*' },
          contentType: status < 400 ? 'application/json' : 'application/problem+json',
          body: JSON.stringify(body),
        })
      : route.continue(),
  )
}

const unavailable = ['Queuing', 'Answering', 'Approving', 'Merging']
const account = { login: 'pedromvgomes', url: 'https://github.com/pedromvgomes' }

/** The connection's answers that the mock data lacks. */
export const connections = {
  expired: { status: 'expired', account, unavailable },
  not_connected: { status: 'not_connected', unavailable },
}
