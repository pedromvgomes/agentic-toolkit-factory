import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  // Relative asset addresses, so the build also loads from files inside the app.
  base: './',
  server: {
    // The page imports the palette and the icon from source/brand, outside this folder.
    fs: { allow: ['.', '../../brand'] },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/vitest.setup.ts'],
  },
})
