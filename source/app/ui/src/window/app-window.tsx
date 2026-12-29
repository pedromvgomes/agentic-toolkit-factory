import './app-window.css'
import { SideNav, ToastRegion } from '@vipengele/react-ui'
import { useRef } from 'react'
import { Link, Navigate, Route, Routes, useLocation } from 'react-router'
import { NotBuilt } from '../screens/not-built.tsx'
import { NotFound } from '../screens/not-found.tsx'
import type { ScreenProps } from '../screens/screen.ts'
import { groups } from './entries.ts'
import { MockDataLabel } from './mock-data-label.tsx'

/** The sidebar and the screen of the current address. */
export function AppWindow(props: ScreenProps) {
  const { pathname } = useLocation()
  const top = useRef<HTMLDivElement>(null)

  return (
    <div className="window">
      <div className="sidebar">
        {/* The Mac draws its window buttons over the start of this strip, which moves the window. The
            attribute acts only on the element pressed, so each element that fills the strip has it. */}
        <div className="sidebar-top" data-tauri-drag-region>
          <div className="sidebar-top-content" ref={top} data-tauri-drag-region>
            {props.state.mockData && <MockDataLabel host={props.host} anchor={top} />}
          </div>
        </div>
        {/* A window is never a phone, so the nav never turns into a drawer. */}
        <SideNav mobileBelow="0px">
          {groups.map(({ label, entries }) => {
            const items = entries.map(({ name, address, icon: Icon }) => (
              <SideNav.Item
                key={address}
                as={Link}
                to={address}
                icon={<Icon />}
                label={name}
                current={pathname === address}
              />
            ))
            return label ? (
              <SideNav.Section key={label} label={label}>
                {items}
              </SideNav.Section>
            ) : (
              items
            )
          })}
        </SideNav>
        {props.state.mockData && <p className="sidebar-foot">GitHub, Claude and the Factory are not used</p>}
      </div>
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
