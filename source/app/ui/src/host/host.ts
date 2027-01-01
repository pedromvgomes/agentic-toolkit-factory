import type { Appearance } from '../theme/index.ts'

export interface HostState {
  /** Whether the app runs on mock data, rather than on the real Factory. */
  mockData: boolean
  signedIn: boolean
  /** Whether a sign-in waits for the person to finish it in the browser. */
  signingIn?: boolean
  /** The signed-in account's address, when it is known. */
  email?: string
  /** Why the last sign-in ended or did not start. */
  signInProblem?: string
  appearance: Appearance
  /** Whether the app opens by itself when its person logs in. */
  openAtLogin: boolean
  versions: { app: string; daemon: string }
  /** The repositories chosen in the current mode, or `null` for all. */
  repositories: string[] | null
}

/** Why the state could not be read, with the mode the app is in where the host knows it. */
export type StartError = Error & { mockData?: boolean }

/** Where the daemon listens, and the credential it asks of a request, if any. Never logged or stored. */
export interface Connection {
  address: string
  credential?: string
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

/**
 * What the mock daemon can be told to do to its data: add something that waits, settle one thing or all of
 * them, have GitHub stop answering or answer again, or go back to the start. Each names the daemon's route.
 */
export type MockChange = 'arrival' | 'settlement' | 'clearance' | 'outage' | 'recovery' | 'reset'

/** All that the page reaches outside itself. A shell may answer later, so every call is asynchronous. */
export interface Host {
  /** Rejects with a `StartError`. */
  readState(): Promise<HostState>
  /**
   * Kept. The host loads the window again afterwards, so no screen has to survive the change. In the Mac
   * app, setting the mode that is on starts a daemon that has been given up.
   */
  setMockData(on: boolean): Promise<void>
  /**
   * Starts the Google sign-in in the person's browser and resolves once it has begun: `readState` tells how
   * it goes and why it ended. Rejects with an `Error` whose message says why it could not be asked for.
   */
  signIn(): Promise<void>
  /** Rejects with an `Error` whose message says why the sign-in is still kept. */
  signOut(): Promise<void>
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
  /** Changes the mock daemon's data. Rejects with an `Error` whose message says why it did not. */
  changeMockInbox(change: MockChange): Promise<void>
  updateState(): Promise<UpdateState>
  /** Looks for a newer version now. Rejects with an `Error` whose message says why it could not look. */
  checkForUpdate(): Promise<UpdateState>
  /**
   * Starts to install the version that was found, and answers at once: `updateState` tells how it goes.
   * The app starts again when it is installed.
   */
  installUpdate(): Promise<void>
  /** Opens the app's window, on the screen at `route` when one is given. */
  openScreen(route?: string): Promise<void>
  /** Hides the menu bar's panel. */
  hidePanel(): Promise<void>
}
