// biome-ignore lint/correctness/noNodejsModules: runs in Node under Playwright, never in the page.
import { spawn } from 'node:child_process'
// biome-ignore lint/correctness/noNodejsModules: runs in Node under Playwright, never in the page.
import { once } from 'node:events'
// biome-ignore lint/correctness/noNodejsModules: runs in Node under Playwright, never in the page.
import { createInterface } from 'node:readline'
// biome-ignore lint/correctness/noNodejsModules: runs in Node under Playwright, never in the page.
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import type { MockChange } from '../src/host/host.ts'

// The mock daemon that every test shares, at the address the browser stand-in names.
const shared = 'http://127.0.0.1:4710'

// `gmake build-app-ui-daemon` builds it.
const binary = fileURLToPath(new URL('../.daemon/agtk-factory-app-daemon', import.meta.url))

/**
 * Gives the page a daemon of its own, with these changes made to its mock data, which ends with the page.
 * A change to the shared daemon's data shows in every test that runs beside the one that makes it.
 */
export async function ownDaemon(page: Page, origin: string, changes: MockChange[]) {
  const daemon = spawn(binary, ['serve', '--mock', '--port', '0', '--allow-origin', origin], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  page.on('close', () => daemon.kill())
  // The first line it prints is the address it listens on.
  const [address] = (await once(createInterface(daemon.stdout), 'line')) as [string]

  for (const change of changes) {
    const response = await fetch(`${address}/daemon/v1/mock/${change}`, { method: 'POST' })
    if (!response.ok) throw new Error(`the mock data was not changed by ${change} (${response.status})`)
  }
  await page.route(`${shared}/**`, (route) => route.continue({ url: route.request().url().replace(shared, address) }))
}

/** Answers one method and address of the API in the mock daemon's place, which has no such case. */
export async function answer(page: Page, method: string, path: string, status: number, body: object) {
  await page.route(`${shared}/api/v1/${path}`, (route) =>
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
