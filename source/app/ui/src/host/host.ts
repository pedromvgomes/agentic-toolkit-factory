import type { Appearance } from '../theme/index.ts'

export interface HostState {
  /** Whether the app runs on mock data, rather than on the real Factory. */
  mockData: boolean
  signedIn: boolean
  appearance: Appearance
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
}
