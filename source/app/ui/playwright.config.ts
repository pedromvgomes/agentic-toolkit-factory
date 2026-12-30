// biome-ignore lint/correctness/noNodejsModules: the suite's settings are run by node, never shipped to a browser
import { env } from 'node:process'
import { defineConfig, devices } from '@playwright/test'

const address = 'http://127.0.0.1:4173'

// A Chromium that is already installed, of whatever version, in place of the one Playwright downloads.
const chromiumPath = env.PLAYWRIGHT_CHROMIUM_PATH

// The size of the mockups, in points and in pixels per point.
const screen = { viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 }

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(env.CI),
  use: { baseURL: address },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...screen,
        launchOptions: chromiumPath ? { executablePath: chromiumPath } : {},
      },
    },
    // The engine of a Mac window.
    { name: 'webkit', use: { ...devices['Desktop Safari'], ...screen } },
  ],
  // Each program is named by path: CI starts the suite in an image without pnpm or Go. A server
  // already on either port may be of another build, so none is reused.
  webServer: [
    {
      // `gmake build-app-ui-daemon` builds it.
      command: `.daemon/agtk-factory-app-daemon serve --mock --allow-origin ${address}`,
      url: 'http://127.0.0.1:4710/api/v1/version',
      reuseExistingServer: false,
    },
    {
      command:
        'node_modules/.bin/vite build && node_modules/.bin/vite preview --host 127.0.0.1 --port 4173 --strictPort',
      url: address,
      reuseExistingServer: false,
    },
  ],
})
