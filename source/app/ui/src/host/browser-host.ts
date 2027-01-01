import type { Appearance } from '../theme/index.ts'
import type { Host } from './host.ts'
import { postMockChange } from './mock-inbox.ts'

const mockDataKey = 'factory.mockData'
const appearanceKey = 'factory.appearance'
// Read and never written here: a browser test sets it, or a person in the console, to see the
// signed-in window.
const signedInKey = 'factory.signedIn'
const openAtLoginKey = 'factory.openAtLogin'

const mockData = () => localStorage.getItem(mockDataKey) === 'true'
const repositoriesKey = (mock: boolean) => `factory.repositories.${mock ? 'mock' : 'real'}`

// The mock daemon asks for no credential. A browser has no address for the real Factory.
const connection = async () => (mockData() ? { address: 'http://127.0.0.1:4710' } : null)

/** The stand-in for a browser, which keeps its state in `localStorage`. */
export function browserHost(reload = () => window.location.reload()): Host {
  return {
    async readState() {
      return {
        mockData: mockData(),
        signedIn: localStorage.getItem(signedInKey) === 'true',
        appearance: (localStorage.getItem(appearanceKey) as Appearance | null) ?? 'system',
        openAtLogin: localStorage.getItem(openAtLoginKey) === 'true',
        versions: { app: 'dev', daemon: 'dev' },
        repositories: JSON.parse(localStorage.getItem(repositoriesKey(mockData())) ?? 'null') as string[] | null,
      }
    },
    async setMockData(on) {
      localStorage.setItem(mockDataKey, String(on))
      reload()
    },
    async signIn() {
      throw new Error('Signing in works only in the Mac app.')
    },
    async signOut() {
      throw new Error('Signing out works only in the Mac app.')
    },
    async setAppearance(appearance) {
      localStorage.setItem(appearanceKey, appearance)
    },
    async setOpenAtLogin(on) {
      localStorage.setItem(openAtLoginKey, String(on))
    },
    async setRepositories(names, mock) {
      if (names) localStorage.setItem(repositoriesKey(mock), JSON.stringify(names))
      else localStorage.removeItem(repositoriesKey(mock))
    },
    async openGitHub(address) {
      if (!address.startsWith('https://github.com/')) throw new Error('Only an address on https://github.com/ is opened.')
      if (mockData()) return false
      window.open(address, '_blank', 'noopener')
      return true
    },
    connection,
    changeMockInbox: async (change) => postMockChange(await connection(), change),
    async updateState() {
      return { state: 'none' }
    },
    async checkForUpdate() {
      throw new Error('Updates work only in the Mac app.')
    },
    async installUpdate() {},
    // A browser has neither the app's window nor its panel.
    async openScreen() {},
    async hidePanel() {},
  }
}
