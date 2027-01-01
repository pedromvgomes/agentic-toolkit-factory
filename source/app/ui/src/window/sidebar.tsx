import { SideNav } from '@vipengele/react-ui'
import { type RefObject, useRef } from 'react'
import { Link, useLocation } from 'react-router'
import { useInbox } from '../api/queries.ts'
import type { ScreenProps } from '../screens/screen.ts'
import type { Choice } from './choice.ts'
import { countsByEntry, needYou } from './counts.ts'
import { groups } from './entries.ts'
import { MockDataLabel } from './mock-data-label.tsx'
import { RepositoryChoice } from './repository-choice.tsx'
import { SidebarFoot } from './sidebar-foot.tsx'
import { useChosenRepositories } from './use-chosen-repositories.ts'

interface SidebarProps extends Omit<ScreenProps, 'onStateChange'> {
  shown: Choice
  wanted: RefObject<Choice>
}

export function Sidebar({ host, state, choose, shown, wanted }: SidebarProps) {
  const { pathname } = useLocation()
  const top = useRef<HTMLDivElement>(null)

  const { covered, rows, chosen, known } = useChosenRepositories(state.repositories)
  const inbox = useInbox(chosen ?? undefined, known)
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
        kept={state.repositories}
        covered={rows}
        chosen={chosen}
        elsewhere={inbox.data?.elsewhere?.needsYou ?? 0}
        shown={shown}
        wanted={wanted}
        choose={choose}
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
