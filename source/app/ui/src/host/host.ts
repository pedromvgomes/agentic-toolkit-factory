import type { Appearance } from '../theme/index.ts'

export interface HostState {
  /** Whether the app runs on mock data, rather than on the real Factory. */
  mockData: boolean
  signedIn: boolean
  appearance: Appearance
  /** Whether the app opens by itself when its person logs in. */
  openAtLogin: boolean
  versions: { app: string; daemon: string }
}

/** Where the daemon listens, and the credential it asks of a request. Never logged or stored. */
export interface Connection {
  address: string
  credential: string
}

/**
 * What the app knows of a newer version of itself. While it installs, `percent` is how much is downloaded,
 * or `null` when that is not known.
 */
export type UpdateState =
  | { state: 'none' }
  | { state: 'available'; version: string }
  | { state: 'installing'; version: string; percent: number | null }
  | { state: 'failed'; version: string; reason: string }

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
  /** `null` where no daemon runs. */
  connection(): Promise<Connection | null>
  updateState(): Promise<UpdateState>
  /** Looks for a newer version now. Rejects with an `Error` whose message says why it could not look. */
  checkForUpdate(): Promise<UpdateState>
  /**
   * Starts to install the version that was found, and answers at once: `updateState` tells how it goes.
   * The app starts again when it is installed.
   */
  installUpdate(): Promise<void>
}
