import { isTauri } from '@tauri-apps/api/core'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { browserHost, tauriHost } from '../host/index.ts'
import { Panel } from './panel.tsx'

const root = document.getElementById('root')
if (!root) throw new Error('panel.html has no #root element')

const inShell = isTauri()
const host = inShell ? tauriHost() : browserHost()

createRoot(root).render(
  <StrictMode>
    <Panel host={host} inShell={inShell} />
  </StrictMode>,
)
