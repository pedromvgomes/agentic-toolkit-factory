import { type InvokeArgs, invoke } from '@tauri-apps/api/core'
import type { Connection, Host, HostState, UpdateState } from './host.ts'
import { postMockChange } from './mock-inbox.ts'

/** A command of the shell. One that fails rejects with a string, and a screen reads an `Error`'s message. */
async function command<T = void>(name: string, args?: InvokeArgs): Promise<T> {
  try {
    return await invoke<T>(name, args)
  } catch (reason) {
    throw new Error(String(reason))
  }
}

/** The sign-in as the daemon tells it. */
interface Session {
  state: 'signed_out' | 'signing_in' | 'signed_in'
  email?: string
  problem?: { code: string; message: string }
}

const reasonOf = ({ code, message }: NonNullable<Session['problem']>) =>
  code === 'account_not_allowed' ? 'This account is not allowed to use the Factory.' : message

/** A call of the daemon's own session route, which is not of the Factory's contract. */
async function session(method: 'GET' | 'POST' | 'DELETE' = 'GET'): Promise<Session> {
  const connection = await command<Connection | null>('connection')
  const response =
    connection &&
    (await fetch(`${connection.address}/daemon/v1/session`, {
      method,
      headers: { authorization: `Bearer ${connection.credential}` },
    }).catch(() => null))
  if (!response) throw new Error('The Factory cannot be reached.')
  const body = await response.json()
  if (!response.ok) throw new Error(body.detail)
  return body
}

// The mode as the page last knew it, for when the shell cannot tell the state. With none kept, mock data
// may be on, so only a kept 'false' says it is off.
const mockDataKey = 'factory.mockData'

/** The host inside the Mac app, where the shell keeps the state and loads the window again by itself. */
export function tauriHost(): Host {
  return {
    async readState() {
      try {
        const state = await command<Omit<HostState, 'signedIn'>>('read_state')
        localStorage.setItem(mockDataKey, String(state.mockData))
        // The mock daemon has no sign-in.
        if (state.mockData) return { ...state, signedIn: false }
        const { state: signIn, email, problem } = await session()
        return {
          ...state,
          signedIn: signIn === 'signed_in',
          signingIn: signIn === 'signing_in',
          email,
          signInProblem: problem && reasonOf(problem),
        }
      } catch (error) {
        throw Object.assign(error as Error, { mockData: localStorage.getItem(mockDataKey) !== 'false' })
      }
    },
    async setMockData(on) {
      await command('set_mock_data', { on })
      localStorage.setItem(mockDataKey, String(on))
    },
    async signIn() {
      await session('POST')
    },
    async signOut() {
      await session('DELETE')
    },
    setAppearance: (appearance) => command('set_appearance', { appearance }),
    setOpenAtLogin: (on) => command('set_open_at_login', { on }),
    setRepositories: (names, mockData) => command('set_repositories', { names, mockData }),
    openGitHub: (address) => command<boolean>('open_github', { address }),
    connection: () => command<Connection | null>('connection'),
    changeMockInbox: async (change) => postMockChange(await command<Connection | null>('connection'), change),
    updateState: () => command<UpdateState>('update_state'),
    checkForUpdate: () => command<UpdateState>('check_for_update'),
    installUpdate: () => command('install_update'),
    openScreen: (route) => command('open_screen', { route }),
    hidePanel: () => command('hide_panel'),
  }
}
