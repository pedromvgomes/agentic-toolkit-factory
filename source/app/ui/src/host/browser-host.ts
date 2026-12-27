import type { Appearance } from '../theme/index.ts'
import type { Host } from './host.ts'

const mockDataKey = 'factory.mockData'
const appearanceKey = 'factory.appearance'
// Read and never written here: a browser test sets it, or a person in the console, to see the
// signed-in window.
const signedInKey = 'factory.signedIn'

/** The stand-in for a browser, which keeps its state in `localStorage`. */
export function browserHost(reload = () => window.location.reload()): Host {
  return {
    async readState() {
      return {
        mockData: localStorage.getItem(mockDataKey) === 'true',
        signedIn: localStorage.getItem(signedInKey) === 'true',
        appearance: (localStorage.getItem(appearanceKey) as Appearance | null) ?? 'system',
      }
    },
    async setMockData(on) {
      localStorage.setItem(mockDataKey, String(on))
      reload()
    },
    async signIn() {
      throw new Error('Signing in works only in the Mac app.')
    },
    async setAppearance(appearance) {
      localStorage.setItem(appearanceKey, appearance)
    },
  }
}
