import type { Host, HostState } from '../host/index.ts'
import type { Choice } from '../window/choice.ts'

/** What every screen is given. */
export interface ScreenProps {
  host: Host
  state: HostState
  /** Reads the state from the host again, after a screen changes what the host keeps. */
  onStateChange: () => void
  /** Saves the choice of repositories, and reads the state again. Rejects as the host does. */
  choose: (choice: Choice) => Promise<void>
}
