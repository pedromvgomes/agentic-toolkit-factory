import { Button, Dialog, RadioButton, RadioGroup, TextField, Typography } from '@vipengele/react-ui'
import { useId, useState } from 'react'
import { useCoverRepository, useUncoveredRepositories } from '../../api/queries.ts'
import { ActionRefusal, ReadRefusal } from '../../api/refusal.tsx'
import type { Host } from '../../host/index.ts'
import { shownName } from '../../window/choice.ts'
import { useHostCall } from '../../window/use-host-call.ts'
import { useOpenGitHub } from '../../window/use-open-github.ts'
import { CoverageChoice } from './coverage-choice.tsx'

interface AddRepositoryProps {
  host: Host
  /** The names of the covered repositories. */
  covered: string[]
  onClose: () => void
}

export function AddRepository({ host, covered, onClose }: AddRepositoryProps) {
  const titleId = useId()
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState('')
  const [runsQueuedWork, setRunsQueuedWork] = useState(false)
  const uncovered = useUncoveredRepositories()
  const cover = useCoverRepository()
  const openGitHub = useOpenGitHub(host)
  const [openFailure, attempt] = useHostCall()

  const names = uncovered.data?.repositories.map((row) => row.repository) ?? []
  const nameOf = (repository: string) => shownName(repository, [...covered, ...names])
  const found = names.filter((name) => nameOf(name).toLowerCase().includes(search.trim().toLowerCase()))
  // Only a repository in view can be added. The choice is kept, and counts again once it is back in view.
  const picked = found.find((name) => name === chosen)
  const accessUrl = uncovered.data?.accessUrl

  return (
    <Dialog aria-labelledby={titleId} open onOpenChange={() => cover.isPending || onClose()}>
      <div className="repositories-dialog">
        <Typography variant="body-lg" as="h2" weight="bold" id={titleId}>
          Add a repository
        </Typography>
        {names.length > 0 && (
          <>
            <TextField
              aria-label="Search by name"
              placeholder="Search by name"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <RadioGroup
              aria-label="Repository"
              className="repositories-found"
              value={picked ?? ''}
              onChange={setChosen}
            >
              {found.map((name) => (
                <label key={name} className="repositories-option">
                  <RadioButton value={name} />
                  {nameOf(name)}
                </label>
              ))}
              {found.length === 0 && 'No repository has this name.'}
            </RadioGroup>
          </>
        )}
        {uncovered.isPending && <Typography variant="body-sm">Reading…</Typography>}
        {/* Present before it has text, because a screen reader announces a change to it. */}
        <Typography variant="body-sm" role="alert">
          {uncovered.error && <ReadRefusal error={uncovered.error} />}
        </Typography>
        {uncovered.isError && (
          <Button variant="secondary" size="sm" onClick={() => uncovered.refetch()}>
            Try again
          </Button>
        )}
        <Typography variant="body-sm" color="secondary">
          Not in the list? The Factory sees only the repositories its GitHub App may use. Give it access on GitHub, then
          come back here.
        </Typography>
        {accessUrl && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => attempt(() => openGitHub(accessUrl, () => void uncovered.refetch()))}
          >
            Give access on GitHub
          </Button>
        )}
        <Typography variant="body-sm" role="alert">
          {openFailure}
        </Typography>
        <CoverageChoice runsQueuedWork={runsQueuedWork} onChange={setRunsQueuedWork} />
        <Typography variant="body-sm" role="alert">
          {cover.error && <ActionRefusal error={cover.error} />}
        </Typography>
        <div className="repositories-actions">
          <Button variant="secondary" aria-disabled={cover.isPending} onClick={onClose}>
            Cancel
          </Button>
          {/* Not `loading`, which would take the focus from the button. */}
          <Button
            variant="primary"
            aria-disabled={!picked || cover.isPending}
            onClick={() => picked && cover.mutate({ repository: picked, runsQueuedWork }, { onSuccess: onClose })}
          >
            {cover.isPending ? 'Adding…' : 'Add'}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
