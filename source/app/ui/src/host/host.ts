import type { Appearance } from '../theme/index.ts'

export interface HostState {
  /** Whether the app runs on mock data, rather than on the real Factory. */
  mockData: boolean
  signedIn: boolean
  appearance: Appearance
  /** Whether the app opens by itself when its person logs in. */
  openAtLogin: boolean
  versions: { app: string; daemon: string }
  /** The repositories chosen in the current mode, or `null` for all. */
  repositories: string[] | null
}

/** Where the daemon listens, and the credential it asks of a request, if any. Never logged or stored. */
export interface Connection {
  address: string
  credential?: string
}

/** All that the page reaches outside itself. A shell may answer later, so every call is asynchronous. */
export interface Host {
  readState(): Promise<HostState>
  /** Kept. The host loads the window again afterwards, so no screen has to survive the change. */
  setMockData(on: boolean): Promise<void>
  /** Starts the Google sign-in. Rejects with an `Error` whose message says why it does not work. */
  signIn(): Promise<void>
  /** Kept. */
  setAppearance(appearance: Appearance): Promise<void>
  /** Kept. */
  setOpenAtLogin(on: boolean): Promise<void>
  /** Kept for the mode `mockData` names, which is the one the page shows, and loads nothing again. */
  setRepositories(names: string[] | null, mockData: boolean): Promise<void>
  /**
   * Opens the address in the person's browser and answers `true`. Rejects an address that does not start
   * with `https://github.com/`. On mock data it opens nothing and answers `false`.
   */
  openGitHub(address: string): Promise<boolean>
  /** `null` where there is no daemon to call. */
  connection(): Promise<Connection | null>
}
