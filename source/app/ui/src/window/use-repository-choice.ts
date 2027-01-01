import { useEffect, useRef, useState } from 'react'
import type { Host } from '../host/index.ts'
import type { Choice } from './choice.ts'

/**
 * The choice of repositories the maintainer wants, and the one way to save another. Every save goes through
 * one `choose`, so it is called once for the window. A save beside it can be overtaken by an older one.
 */
export function useRepositoryChoice(host: Host, mockData: boolean, kept: Choice, onStateChange: () => void) {
  // `kept` follows a press only after a save and a read, so the boxes draw the wanted choice and the next
  // press starts from it. The ref has it before the next render, the state is what redraws the boxes.
  const wanted = useRef(kept)
  const [shown, setShown] = useState(kept)
  const saved = useRef(kept)
  const unread = useRef(false)
  const pending = useRef(0)
  const lastSave = useRef(Promise.resolve())

  function want(choice: Choice) {
    wanted.current = choice
    setShown(choice)
  }

  useEffect(() => {
    if (pending.current !== 0) return
    saved.current = kept
    want(kept)
  }, [kept])

  /** Rejects as the host does. */
  async function choose(choice: Choice) {
    want(choice)
    pending.current += 1
    // One after another, so that the newest choice is the one that stays saved.
    const save = lastSave.current.then(() => host.setRepositories(choice, mockData))
    // A failed save does not stop the ones after it.
    lastSave.current = save.catch(() => {})
    try {
      await save
      saved.current = choice
      unread.current = true
    } finally {
      pending.current -= 1
      if (pending.current === 0) {
        want(saved.current)
        // Also when the newest save failed after an earlier one worked, which the window does not show yet.
        if (unread.current) onStateChange()
        unread.current = false
      }
    }
  }

  return { shown, wanted, choose }
}
