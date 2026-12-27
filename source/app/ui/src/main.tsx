import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app.tsx'
import { browserHost } from './host/index.ts'

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root element')

const host = browserHost()

createRoot(root).render(
  <StrictMode>
    <App host={host} />
  </StrictMode>,
)
