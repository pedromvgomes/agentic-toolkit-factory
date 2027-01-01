import {
  Archive,
  ArrowRight,
  Book,
  createLucideIcon,
  Gauge,
  GitMerge,
  GitPullRequest,
  type LucideIcon,
  MessageSquareText,
  OctagonMinus,
  Play,
  Settings2,
  SquarePen,
} from 'lucide-react'
import type { ComponentType } from 'react'
import { Floor } from '../screens/floor/floor.tsx'
import { Repositories } from '../screens/repositories/repositories.tsx'
import type { ScreenProps } from '../screens/screen.ts'
import { Settings } from '../screens/settings/settings.tsx'

// Lucide has neither a conveyor nor a list with a spine, so these two are drawn in its style.
const Conveyor = createLucideIcon('conveyor', [
  ['path', { d: 'M5 13V7h5v6M14 13V7h5v6M2 13h20', key: 'belt' }],
  ['circle', { cx: '6', cy: '18', r: '1.5', key: 'left' }],
  ['circle', { cx: '12', cy: '18', r: '1.5', key: 'middle' }],
  ['circle', { cx: '18', cy: '18', r: '1.5', key: 'right' }],
])
const Ranked = createLucideIcon('ranked', [['path', { d: 'M14 5H4v14h17M4 12h17', key: 'lines' }]])

export interface Entry {
  name: string
  address: string
  icon: LucideIcon
  /** Absent until the screen is built. */
  screen?: ComponentType<ScreenProps>
}

/** The sidebar, in its order. Each group after the first has a heading. */
export const groups: { label?: string; entries: Entry[] }[] = [
  { entries: [{ name: 'Floor', address: '/floor', icon: Conveyor, screen: Floor }] },
  {
    label: 'Plan',
    entries: [
      { name: 'New work', address: '/new-work', icon: SquarePen },
      { name: 'Detailing', address: '/detailing', icon: MessageSquareText },
      { name: 'Backlog', address: '/backlog', icon: Ranked },
    ],
  },
  {
    label: 'Deliver',
    entries: [
      { name: 'Stopped items', address: '/stopped-items', icon: OctagonMinus },
      { name: 'Pull requests', address: '/pull-requests', icon: GitPullRequest },
      { name: 'Merge', address: '/merge', icon: GitMerge },
      { name: 'Deferred findings', address: '/deferred-findings', icon: Archive },
    ],
  },
  {
    label: 'Machine',
    entries: [
      { name: 'Executions', address: '/executions', icon: Play },
      { name: 'Dispatch', address: '/dispatch', icon: ArrowRight },
      { name: 'Usage', address: '/usage', icon: Gauge },
      { name: 'Repositories', address: '/repositories', icon: Book, screen: Repositories },
      { name: 'Settings', address: '/settings', icon: Settings2, screen: Settings },
    ],
  },
]
