import { SideNav } from '@vipengele/react-ui'
import { useRef } from 'react'
import { Link, useLocation } from 'react-router'
import { useCoveredRepositories, useInbox } from '../api/queries.ts'
import type { ScreenProps } from '../screens/screen.ts'
import { effectiveChoice } from './choice.ts'
import { countsByEntry, needYou } from './counts.ts'
import { groups } from './entries.ts'
import { MockDataLabel } from './mock-data-label.tsx'
import { RepositoryChoice } from './repository-choice.tsx'
import { SidebarFoot } from './sidebar-foot.tsx'

export function Sidebar({ host, state, onStateChange }: ScreenProps) {
  const { pathname } = useLocation()
  const top = useRef<HTMLDivElement>(null)

  const covered = useCoveredRepositories()
  const rows = covered.data?.repositories.filter((row) => row.covered)
  const names = rows?.map((row) => row.repository)
  const chosen = names ? effectiveChoice(state.repositories, names) : null
  // A kept choice narrows only once it is known which of its names are covered.
  const inbox = useInbox(chosen ?? undefined, state.repositories === null || names !== undefined)
  const counts = countsByEntry(inbox.data?.items ?? [])

  return (
    <div className="sidebar">
      {/* The Mac draws its window buttons over the start of this strip, which moves the window. The
          attribute acts only on the element pressed, so each element that fills the strip has it. */}
      <div className="sidebar-top" data-tauri-drag-region>
        <div className="sidebar-top-content" ref={top} data-tauri-drag-region>
          {state.mockData && <MockDataLabel host={host} anchor={top} />}
        </div>
      </div>
      <RepositoryChoice
        host={host}
        mockData={state.mockData}
        kept={state.repositories}
        covered={rows}
        chosen={chosen}
        elsewhere={inbox.data?.elsewhere?.needsYou ?? 0}
        onStateChange={onStateChange}
      />
      {/* A window is never a phone, so the nav never turns into a drawer. */}
      <SideNav mobileBelow="0px">
        {groups.map(({ label, entries }) => {
          const items = entries.map(({ name, address, icon: Icon }) => {
            const count = counts.get(address)
            return (
              <SideNav.Item
                key={address}
                as={Link}
                to={address}
                icon={<Icon />}
                label={
                  <>
                    {name}
                    {count && <span className="count">{count}</span>}
                  </>
                }
                aria-label={count ? `${name}, ${needYou(count)}` : undefined}
                current={pathname === address}
              />
            )
          })
          return label ? (
            <SideNav.Section key={label} label={label}>
              {items}
            </SideNav.Section>
          ) : (
            items
          )
        })}
      </SideNav>
      <SidebarFoot mockData={state.mockData} inbox={inbox} coveredFailed={covered.isError} />
    </div>
  )
}
