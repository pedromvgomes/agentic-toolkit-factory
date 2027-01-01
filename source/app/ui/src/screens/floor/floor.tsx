import './floor.css'
import { Button, Typography } from '@vipengele/react-ui'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { type InboxOrder, useInbox } from '../../api/queries.ts'
import { ReadRefusal } from '../../api/refusal.tsx'
import { useChosenRepositories } from '../../window/use-chosen-repositories.ts'
import { Page } from '../page.tsx'
import type { ScreenProps } from '../screen.ts'
import { Elsewhere } from './elsewhere.tsx'
import { NeedsList } from './needs-list.tsx'
import { headingOf, subtitleOf } from './words.ts'

/** What needs the maintainer in the chosen repositories. */
export function Floor({ host, state, onStateChange }: ScreenProps) {
  const [order, setOrder] = useState<InboxOrder>('most_blocking')
  const { covered, names, chosen, known } = useChosenRepositories(state.repositories)
  const inbox = useInbox(chosen ?? undefined, known, order)
  const navigate = useNavigate()
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.key !== 'n') return
      event.preventDefault()
      navigate('/new-work')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate])

  async function showAll() {
    await host.setRepositories(null, state.mockData)
    onStateChange()
    // The box goes with its button, so the focus moves to the top of the screen.
    root.current?.querySelector<HTMLButtonElement>('.floor-new-work')?.focus()
  }

  const data = inbox.data
  // Without the covered repositories a kept choice reads no inbox, so their failure is the list's.
  const failed = known ? inbox : covered

  return (
    <div className="floor" ref={root}>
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
        {data ? (
          <>
            <NeedsList
              host={host}
              items={data.items}
              readAt={data.github.readAt}
              covered={names ?? []}
              order={order}
              onOrderChange={setOrder}
            />
            {data.elsewhere && (
              <Elsewhere
                host={host}
                elsewhere={data.elsewhere}
                readAt={data.github.readAt}
                covered={names ?? []}
                onShowAll={showAll}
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
                <Button variant="secondary" onClick={() => failed.refetch()}>
                  Try again
                </Button>
              </>
            ) : (
              <Typography variant="body-sm">Reading…</Typography>
            )}
          </div>
        )}
      </Page>
    </div>
  )
}
