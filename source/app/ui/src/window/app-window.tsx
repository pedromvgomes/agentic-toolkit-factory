import './app-window.css'
import { ToastRegion } from '@vipengele/react-ui'
import { Navigate, Route, Routes } from 'react-router'
import { NotBuilt } from '../screens/not-built.tsx'
import { NotFound } from '../screens/not-found.tsx'
import type { ScreenProps } from '../screens/screen.ts'
import { groups } from './entries.ts'
import { Sidebar } from './sidebar.tsx'

/** The sidebar and the screen of the current address. */
export function AppWindow(props: ScreenProps) {
  return (
    <div className="window">
      <Sidebar {...props} />
      <main className="window-main">
        <Routes>
          <Route path="/" element={<Navigate to="/floor" replace />} />
          {groups
            .flatMap((group) => group.entries)
            .map(({ name, address, screen: Screen }) => (
              <Route key={address} path={address} element={Screen ? <Screen {...props} /> : <NotBuilt name={name} />} />
            ))}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      <ToastRegion />
    </div>
  )
}
