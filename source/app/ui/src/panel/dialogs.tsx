import type { UseMutationResult } from '@tanstack/react-query'
import { Button, Dialog, Link, toast, Typography } from '@vipengele/react-ui'
import { type ReactNode, useEffect, useId } from 'react'
import type { components } from '../api/contract.ts'
import {
  useBacklogIssueOnce,
  useCancelExecution,
  useMergePullRequest,
  usePullRequestOnce,
  useQueueItem,
} from '../api/queries.ts'
import type { Host } from '../host/index.ts'
import { useOpenGitHub } from '../window/use-open-github.ts'
import { Refusal, useSend } from './action.tsx'

interface Asking {
  /** The button that opened the dialog, which gets the focus back. */
  opener: HTMLElement
  onClose: () => void
  onSettings: () => void
}

/** Asks before it sends `action`, and closes once it is done. */
function ActionDialog<T>({
  question,
  confirmLabel,
  danger = false,
  action,
  sends,
  readError = null,
  opener,
  onClose,
  onSettings,
  children,
}: Asking & {
  question: string
  confirmLabel: string
  danger?: boolean
  action: UseMutationResult<void, Error, T>
  /** What the action is sent with, which is what the dialog shows. While absent, nothing can be sent. */
  sends?: T
  readError?: Error | null
  children: ReactNode
}) {
  const titleId = useId()
  const wordsId = useId()
  const send = useSend(action, onClose)
  // The browser gives the focus back only to what had it, and WebKit gives a clicked button none.
  useEffect(() => () => opener.focus(), [opener])

  return (
    <Dialog
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={wordsId}
      open
      onOpenChange={() => action.isPending || onClose()}
    >
      <div className="panel-dialog">
        <Typography variant="body-lg" as="h2" weight="bold" id={titleId}>
          {question}
        </Typography>
        {/* The words come after the dialog has opened, so a change to them is announced. */}
        <div className="panel-dialog-words" id={wordsId} aria-live="polite">
          {children}
        </div>
        <Refusal error={action.error ?? readError} read={!action.error} onSettings={onSettings} />
        <div className="panel-dialog-actions">
          <Button variant="secondary" aria-disabled={action.isPending} onClick={() => action.isPending || onClose()}>
            Cancel
          </Button>
          {/* Not `disabled` or `loading`, which would take the focus from the button. */}
          <Button
            variant={danger ? 'danger' : 'primary'}
            aria-disabled={sends === undefined || action.isPending}
            onClick={() => sends !== undefined && send(sends)}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

/** Asks before it queues an item, or allows a stopped one more passes, with the body and passes it read. */
export function QueueDialog({
  host,
  kind,
  issue: { repository, number },
  ...asking
}: Asking & { host: Host; kind: 'queue' | 'allow_passes'; issue: components['schemas']['IssueRef'] }) {
  const { data: item, error } = useBacklogIssueOnce(repository, number)
  const openGitHub = useOpenGitHub(host)
  const offered = item?.actions.find((each) => each.kind === kind)
  const passes = kind === 'allow_passes' ? offered?.passes : undefined
  // Without their number, passes would be sent as a plain queue.
  const allowed = item && offered && (kind === 'queue' || passes)
  return (
    <ActionDialog
      {...asking}
      question={kind === 'queue' ? 'Queue this item?' : 'Allow more passes?'}
      confirmLabel={kind === 'queue' ? 'Queue' : 'Allow passes'}
      action={useQueueItem()}
      sends={allowed ? { repository, number, bodyHash: item.bodyHash, passes } : undefined}
      readError={error}
    >
      {!item && !error && <p>Reading…</p>}
      {item && (
        <>
          <p className="panel-name">{item.title}</p>
          <p>
            {/* No href: the webview's context menu can follow one, past the host's check of the address. */}
            <Link
              as="button"
              type="button"
              className="panel-link"
              onClick={() => openGitHub(item.issue.url, () => {}).catch((failure: Error) => toast(failure.message))}
            >
              {repository}#{number}
            </Link>
          </p>
          {passes && <p>{passes === 1 ? '1 more review pass.' : `${passes} more review passes.`}</p>}
          <p>
            {allowed
              ? 'Queuing it vouches for its body as it is now, which this panel does not show.'
              : 'This can no longer be done with the item.'}
          </p>
        </>
      )}
    </ActionDialog>
  )
}

const risks = { low: 'low', high: 'high', not_assessed: 'not assessed' }

/** Asks before it merges a pull request at `headCommit`, the head its entry in the list gave. */
export function MergeDialog({
  pullRequest: { repository, number },
  headCommit,
  ...asking
}: Asking & { pullRequest: components['schemas']['PullRequestRef']; headCommit: string }) {
  const { data: read, error } = usePullRequestOnce(repository, number)
  const { risk, release } = read ?? {}
  const allowed = read?.actions.some((each) => each.kind === 'merge')
  // What the read says of another head is not about what the list offered to merge.
  const moved = read !== undefined && read.headCommit !== headCommit
  const confirmed = risk?.level === 'high' || release ? true : undefined
  return (
    <ActionDialog
      {...asking}
      question="Merge this pull request?"
      confirmLabel="Merge"
      action={useMergePullRequest()}
      sends={allowed && !moved ? { repository, number, headCommit, confirmed } : undefined}
      readError={error}
    >
      {!read && !error && <p>Reading…</p>}
      {read && (
        <>
          <p className="panel-name">{read.title}</p>
          <p className="panel-quiet">
            {repository}#{number}
          </p>
          {!allowed ? (
            <p>This can no longer be merged.</p>
          ) : moved ? (
            <p>The pull request has new commits since the list was read.</p>
          ) : (
            <>
              <p>{read.confirmation ?? 'Merging cannot be undone.'}</p>
              <p>{risk ? `Risk: ${risks[risk.level]}. ${risk.reason}` : 'Risk: not assessed.'}</p>
              {release && <p>Releases {[release.module, release.version].filter(Boolean).join(' ')}.</p>}
            </>
          )}
        </>
      )}
    </ActionDialog>
  )
}

/** Asks before it stops an Execution, which it names as the list did when its button was pressed. */
export function StopDialog({
  execution: { id, title, startedBy },
  ...asking
}: Asking & { execution: components['schemas']['Execution'] }) {
  return (
    <ActionDialog
      {...asking}
      question="Stop this Execution?"
      confirmLabel="Stop"
      danger
      action={useCancelExecution()}
      sends={id}
    >
      <p className="panel-name">{title}</p>
      <p>{startedBy === 'label' ? 'Its work stops, and its item waits to be queued again.' : 'Its work stops.'}</p>
    </ActionDialog>
  )
}
