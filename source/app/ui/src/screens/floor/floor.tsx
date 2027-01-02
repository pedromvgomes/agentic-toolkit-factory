import './floor.css'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Typography } from '@vipengele/react-ui'
import { type FocusEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import {
  type InboxOrder,
  useDispatch,
  useExecutions,
  useInbox,
  useMergedToday,
  useSummary,
} from '../../api/queries.ts'
import { ReadRefusal } from '../../api/refusal.tsx'
import { useChosenRepositories } from '../../window/use-chosen-repositories.ts'
import { Page } from '../page.tsx'
import type { ScreenProps } from '../screen.ts'
import { stationNames, waitingAt } from './captions.ts'
import { Elsewhere } from './elsewhere.tsx'
import { NeedsList } from './needs-list.tsx'
import { NothingWaiting } from './nothing-waiting.tsx'
import { OfflineBanner } from './offline-banner.tsx'
import { Running } from './running.tsx'
import { type Station, Stations } from './stations.tsx'
import { headingOf, subtitleOf } from './words.ts'

/** What needs the maintainer in the chosen repositories. */
export function Floor({ host, state, choose }: ScreenProps) {
  const [order, setOrder] = useState<InboxOrder>('most_blocking')
  const [station, setStation] = useState<Station['station']>()
  const { covered, names, chosen, known } = useChosenRepositories(state.repositories)
  const inbox = useInbox(chosen ?? undefined, known, order)
  const summary = useSummary(chosen ?? undefined, known)
  const running = useExecutions('running', chosen ?? undefined, known)
  // What runs outside the choice is said beside the capacity, which every repository shares.
  const everywhere = useExecutions('running', undefined, chosen !== null)
  const dispatch = useDispatch()
  const merged = useMergedToday(chosen ?? undefined, known)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const root = useRef<HTMLDivElement>(null)
  const focused = useRef<Element>(null)

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.key !== 'n') return
      event.preventDefault()
      navigate('/new-work')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate])

  // When an update removes the element that holds the focus, the focus moves to the top of the screen, or it drops
  // to the body. Without dependencies, because any read can remove one.
  useLayoutEffect(() => {
    if (!focused.current || focused.current.isConnected) return
    focused.current = null
    if (document.activeElement === document.body) focusNewWork()
  })

  function focusNewWork() {
    root.current?.querySelector<HTMLButtonElement>('.floor-new-work')?.focus()
  }

  // An element the maintainer leaves is forgotten, so its removal does not pull the focus back. One that is still
  // the active element was blurred with the whole window. Chrome also blurs an element as it is removed, which does
  // not arrive here, because React handles no events while it updates the page.
  function onBlur({ target }: FocusEvent) {
    if (document.activeElement !== target) focused.current = null
  }

  // The button that asked goes with the filter, so the focus moves to the station that held it.
  function clearStation() {
    root.current?.querySelector<HTMLButtonElement>('.floor-station-pick[aria-pressed="true"]')?.focus()
    setStation(undefined)
  }

  const data = inbox.data
  const offline = data?.github.reachable === false
  // Without the covered repositories a kept choice reads no inbox, so their failure is the list's.
  const failed = known ? inbox : covered

  return (
    <div
      className="floor"
      ref={root}
      onFocus={({ target }) => {
        focused.current = target
      }}
      onBlur={onBlur}
    >
      <Page
        title={data ? headingOf(data.items.length, chosen !== null, data.github) : 'Floor'}
        subtitle={data && subtitleOf(data.items.length, data.github.reachable, chosen, names)}
      >
        <Button
          variant="secondary"
          className="floor-new-work"
          aria-keyshortcuts="Meta+N"
          onClick={() => navigate('/new-work')}
        >
          New work
          <kbd aria-hidden="true">⌘N</kbd>
        </Button>
        {offline && (
          <OfflineBanner readAt={data.github.readAt} onTryAgain={() => queryClient.invalidateQueries()} />
        )}
        <Stations
          summary={summary}
          items={data?.items}
          dispatch={dispatch.data}
          mergedToday={merged.data?.total}
          narrowed={chosen !== null}
          picked={station}
          onPick={setStation}
        />
        <div className="floor-columns">
          <div className="floor-main">
            {data ? (
              <>
                {inbox.error && (
                  <div className="floor-inbox-failure">
                    <Typography variant="body-sm" role="alert">
                      <ReadRefusal error={inbox.error} />
                    </Typography>
                  </div>
                )}
                {data.items.length === 0 && !station ? (
                  <NothingWaiting summary={summary.data} />
                ) : (
                  <NeedsList
                    host={host}
                    items={station ? waitingAt(station, data.items) : data.items}
                    station={station && stationNames[station]}
                    onShowEvery={clearStation}
                    readAt={data.github.readAt}
                    covered={names ?? []}
                    order={order}
                    onOrderChange={setOrder}
                    offline={offline}
                  />
                )}
                {data.elsewhere && (
                  <Elsewhere
                    host={host}
                    elsewhere={data.elsewhere}
                    readAt={data.github.readAt}
                    covered={names ?? []}
                    onShowAll={() => choose(null)}
                  />
                )}
              </>
            ) : (
              <div className="page-body">
                {failed.error ? (
                  <>
                    <Typography variant="body-sm" role="alert">
                      <ReadRefusal error={failed.error} />
                    </Typography>
                    <Button variant="secondary" onClick={() => void failed.refetch()}>
                      Try again
                    </Button>
                    {/* The list holds the order control, so a failed read of another order needs its own way back. */}
                    {order !== 'most_blocking' && ' '}
                    {order !== 'most_blocking' && (
                      <Button variant="secondary" onClick={() => setOrder('most_blocking')}>
                        Most blocking first
                      </Button>
                    )}
                  </>
                ) : (
                  <Typography variant="body-sm">Reading…</Typography>
                )}
              </div>
            )}
          </div>
          <Running
            host={host}
            running={running}
            everywhere={everywhere.data}
            dispatch={dispatch}
            chosen={chosen}
            covered={names ?? []}
            offline={offline}
          />
        </div>
      </Page>
    </div>
  )
}
