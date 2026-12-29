import type { Host, HostState } from '../host/index.ts'

/** What every screen is given. */
export interface ScreenProps {
  host: Host
  state: HostState
  /** Reads the state from the host again, after a screen changes what the host keeps. */
  onStateChange: () => void
}
