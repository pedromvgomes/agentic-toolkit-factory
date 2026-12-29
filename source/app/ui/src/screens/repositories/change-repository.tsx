import { Button, ConfirmDialog, Dialog, Typography } from '@vipengele/react-ui'
import { useEffect, useId, useRef, useState } from 'react'
import type { components } from '../../api/contract.ts'
import { useCoverRepository, useUncoverRepository } from '../../api/queries.ts'
import { ActionRefusal } from '../../api/refusal.tsx'
import { CoverageChoice } from './coverage-choice.tsx'

interface ChangeRepositoryProps {
  row: components['schemas']['Repository']
  /** The repository's name as the screen shows it. */
  name: string
  onClose: () => void
}

export function ChangeRepository({ row: { repository, ...row }, name, onClose }: ChangeRepositoryProps) {
  const titleId = useId()
  const [runsQueuedWork, setRunsQueuedWork] = useState(row.runsQueuedWork)
  const [confirming, setConfirming] = useState(false)
  const cover = useCoverRepository()
  const uncover = useUncoverRepository()
  const question = useRef<HTMLDialogElement>(null)

  // The library disables the button that confirms while it waits, which takes the focus out of the question.
  useEffect(() => {
    if (uncover.isError) question.current?.querySelector('button')?.focus()
  }, [uncover.isError])

  function askToStop() {
    uncover.reset()
    setConfirming(true)
  }

  return (
    // Escape can reach both dialogs, and then closes only the question.
    <Dialog aria-labelledby={titleId} open onOpenChange={() => cover.isPending || confirming || onClose()}>
      <div className="repositories-dialog">
        <Typography variant="body-lg" as="h2" weight="bold" id={titleId}>
          Change {name}
        </Typography>
        <CoverageChoice runsQueuedWork={runsQueuedWork} onChange={setRunsQueuedWork} />
        {/* Present before it has text, because a screen reader announces a change to it. */}
        <Typography variant="body-sm" role="alert">
          {cover.error && <ActionRefusal error={cover.error} />}
        </Typography>
        <div className="repositories-actions">
          <Button
            variant="secondary"
            className="repositories-stop"
            aria-disabled={cover.isPending}
            onClick={askToStop}
          >
            Stop covering…
          </Button>
          <Button variant="secondary" aria-disabled={cover.isPending} onClick={onClose}>
            Cancel
          </Button>
          {/* Not `loading`, which would take the focus from the button. */}
          <Button
            variant="primary"
            aria-disabled={cover.isPending}
            onClick={() => cover.mutate({ repository, runsQueuedWork }, { onSuccess: onClose })}
          >
            {cover.isPending ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        ref={question}
        tone="danger"
        title={`Stop covering ${name}?`}
        description={
          <>
            {name} leaves every list, and nothing starts there. Nothing on GitHub changes.
            <span role="alert" className="repositories-refusal">
              {uncover.error && <ActionRefusal error={uncover.error} />}
            </span>
          </>
        }
        confirmLabel="Stop covering"
        open={confirming}
        onOpenChange={setConfirming}
        onConfirm={() => uncover.mutateAsync(repository).then(onClose)}
      />
    </Dialog>
  )
}
