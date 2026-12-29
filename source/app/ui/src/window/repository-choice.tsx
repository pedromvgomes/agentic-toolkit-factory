import './repository-choice.css'
import { Button, Checkbox, Popover, Typography } from '@vipengele/react-ui'
import { Book, ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { components } from '../api/contract.ts'
import type { Host } from '../host/index.ts'
import { type Choice, effectiveChoice, shownName, toggled } from './choice.ts'
import { needYou } from './counts.ts'
import { useHostCall } from './use-host-call.ts'

interface RepositoryChoiceProps {
  host: Host
  /** The mode the page shows, which each save names. */
  mockData: boolean
  /** As the host keeps it, which may name repositories that are not covered. */
  kept: Choice
  /** Absent until they are read. */
  covered?: components['schemas']['Repository'][]
  chosen: Choice
  /** How many things need the maintainer in the repositories left out. */
  elsewhere: number
  onStateChange: () => void
}

/** The control that narrows the window to some repositories, and the line on what that leaves out. */
export function RepositoryChoice({ host, mockData, kept, covered, chosen, elsewhere, onStateChange }: RepositoryChoiceProps) {
  const [open, setOpen] = useState(false)
  const [failure, attempt] = useHostCall()
  const root = useRef<HTMLDivElement>(null)
  const names = covered?.map((row) => row.repository) ?? []

  // `kept` follows a press only after a save and a read, so the boxes draw the wanted choice and the next
  // press starts from it. The ref has it before the next render, the state is what redraws the boxes.
  const wanted = useRef(kept)
  const [shown, setShown] = useState(kept)
  const saved = useRef(kept)
  const unread = useRef(false)
  const pending = useRef(0)
  const lastSave = useRef(Promise.resolve(true))

  function want(choice: Choice) {
    wanted.current = choice
    setShown(choice)
  }

  useEffect(() => {
    if (pending.current !== 0) return
    saved.current = kept
    want(kept)
  }, [kept])

  async function choose(choice: Choice) {
    want(choice)
    pending.current += 1
    // One after another, so that the newest choice is the one that stays saved.
    lastSave.current = lastSave.current.then(() => attempt(() => host.setRepositories(choice, mockData)))
    const worked = await lastSave.current
    pending.current -= 1
    if (worked) {
      saved.current = choice
      unread.current = true
    }
    if (pending.current === 0) {
      want(saved.current)
      // Also when the newest save failed after an earlier one worked, which the window does not show yet.
      if (unread.current) onStateChange()
      unread.current = false
    }
    return worked
  }

  async function showAll() {
    // The line goes with its button, so the focus moves to the control above it.
    if (await choose(null)) root.current?.querySelector('button')?.focus()
  }

  function controlName() {
    if (!covered) return kept ? 'Some repositories' : 'All repositories'
    if (!chosen) return 'All repositories'
    if (chosen.length === 1) return shownName(chosen[0], names)
    return `${chosen.length} of ${covered.length} repositories`
  }

  const ticked = effectiveChoice(shown, names)

  // Present before it has text, because a screen reader announces a change to it.
  const alert = (
    <Typography variant="body-sm" role="alert" className="choice-failure">
      {failure}
    </Typography>
  )
  const control = (
    <Button
      variant="secondary"
      className="choice-control"
      aria-haspopup="dialog"
      aria-expanded={open}
      disabled={!covered}
    >
      <Book size={16} aria-hidden="true" />
      <span className="choice-name">{controlName()}</span>
      <ChevronDown size={16} aria-hidden="true" />
    </Button>
  )

  return (
    <div className="choice" ref={root}>
      {covered ? (
        // Not modal, because the library gives a modal panel no name: the dialog inside is the named one.
        <Popover
          modal={false}
          placement="bottom-start"
          open={open}
          onOpenChange={setOpen}
          className="choice-panel"
          content={
            <div role="dialog" aria-label="Choose repositories">
              <div className="choice-rows choice-all">
                <Row
                  name="All repositories"
                  count={covered.reduce((sum, row) => sum + row.needsYou, 0)}
                  checked={!ticked}
                  onChange={() => choose(null)}
                />
              </div>
              <div className="choice-rows">
                {covered.map(({ repository, needsYou }) => (
                  <Row
                    key={repository}
                    name={shownName(repository, names)}
                    count={needsYou}
                    checked={!ticked || ticked.includes(repository)}
                    onChange={() => choose(toggled(effectiveChoice(wanted.current, names), names, repository))}
                  />
                ))}
              </div>
              <div className="choice-hint">
                Applies to every screen and stays until you change it. Notifications and the menu bar cover all
                repositories.
                {alert}
              </div>
            </div>
          }
        >
          {control}
        </Popover>
      ) : (
        control
      )}
      {elsewhere > 0 && (
        <div className="choice-elsewhere">
          <span>
            {elsewhere} more {elsewhere === 1 ? 'needs' : 'need'} you elsewhere
          </span>
          <Button variant="ghost" size="sm" onClick={showAll}>
            Show all
          </Button>
        </div>
      )}
      {!open && alert}
    </div>
  )
}

function Row(props: { name: string; count: number; checked: boolean; onChange: () => void }) {
  return (
    <Checkbox
      aria-label={`${props.name}, ${needYou(props.count)}`}
      checked={props.checked}
      onChange={props.onChange}
      label={
        <>
          <span className="choice-name">{props.name}</span>
          <span className="count">{props.count}</span>
        </>
      }
    />
  )
}
