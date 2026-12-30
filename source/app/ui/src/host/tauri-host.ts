import { type InvokeArgs, invoke } from '@tauri-apps/api/core'
import type { Connection, Host, HostState, UpdateState } from './host.ts'

/** A command of the shell. One that fails rejects with a string, and a screen reads an `Error`'s message. */
async function command<T = void>(name: string, args?: InvokeArgs): Promise<T> {
  try {
    return await invoke<T>(name, args)
  } catch (reason) {
    throw new Error(String(reason))
  }
}

/** The host inside the Mac app, where the shell keeps the state and loads the window again by itself. */
export function tauriHost(): Host {
  return {
    async readState() {
      const state = await command<Omit<HostState, 'signedIn'>>('read_state')
      return { ...state, signedIn: false }
    },
    setMockData: (on) => command('set_mock_data', { on }),
    async signIn() {
      throw new Error('This version of the app cannot sign in yet.')
    },
    setAppearance: (appearance) => command('set_appearance', { appearance }),
    setOpenAtLogin: (on) => command('set_open_at_login', { on }),
    setRepositories: (names, mockData) => command('set_repositories', { names, mockData }),
    openGitHub: (address) => command<boolean>('open_github', { address }),
    connection: () => command<Connection | null>('connection'),
    updateState: () => command<UpdateState>('update_state'),
    checkForUpdate: () => command<UpdateState>('check_for_update'),
    installUpdate: () => command('install_update'),
  }
}
