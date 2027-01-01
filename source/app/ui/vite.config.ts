import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  // Relative asset addresses, so the build also loads from files inside the app.
  base: './',
  // The window's page and the menu bar panel's.
  build: {
    rolldownOptions: {
      input: [resolve(import.meta.dirname, 'index.html'), resolve(import.meta.dirname, 'panel.html')],
    },
  },
  server: {
    // The mock daemon admits this port's origin only, so another port would be refused.
    port: 5173,
    strictPort: true,
    // The page imports the palette and the icon from source/brand, outside this folder.
    fs: { allow: ['.', '../../brand'] },
  },
  test: {
    environment: 'jsdom',
    // The browser suite is Playwright's to run.
    exclude: [...configDefaults.exclude, 'e2e/**'],
    setupFiles: ['./src/vitest.setup.ts'],
  },
})
