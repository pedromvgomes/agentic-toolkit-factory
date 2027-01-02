import { useQueryClient } from '@tanstack/react-query'
import { Button, Link, Typography } from '@vipengele/react-ui'
import { Check, Circle, X } from 'lucide-react'
import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import type { components } from '../api/contract.ts'
import { useAnswerQuestion, useExecution, useSendForFixes } from '../api/queries.ts'
import type { Host } from '../host/index.ts'
import { entryOf } from '../window/counts.ts'
import { useHostCall } from '../window/use-host-call.ts'
import { useOpenGitHub } from '../window/use-open-github.ts'
import { Refusal, useSend } from './action.tsx'
import { MergeDialog, QueueDialog } from './dialogs.tsx'

type InboxItem = components['schemas']['InboxItem']

// A shape beside each colour, so that a state is told without colour.
const marks = {
  waiting: <Circle size={10} fill="currentColor" aria-hidden="true" />,
  stopped: <X size={14} strokeWidth={3} aria-hidden="true" />,
  ready: <Check size={14} strokeWidth={3} aria-hidden="true" />,
}

/** What a dialog asks about, as its button was pressed. */
type Asked =
  | { kind: 'merge'; pullRequest: components['schemas']['PullRequestRef']; headCommit: string; opener: HTMLElement }
  | { kind: 'queue' | 'allow_passes'; issue: components['schemas']['IssueRef']; opener: HTMLElement }

const inWindow = 'Answer in the window…'

// A press this soon after the list moved was aimed at what stood there before, and an option sends at once.
const settlingMs = 500

export function NeedsYou({
  host,
  items,
  onOpen,
}: {
  host: Host
  /** Absent until they are read. */
  items?: InboxItem[]
  onOpen: (route: string) => void
}) {
  const queryClient = useQueryClient()
  const openGitHub = useOpenGitHub(host)
  const [failure, attempt] = useHostCall()
  // Held here and not in the row, which goes when a refresh takes its entry away.
  const [asked, setAsked] = useState<Asked>()
  // When a row last appeared, went or changed its question.
  const changed = useRef(0)
  const dialog = { onClose: () => setAsked(undefined), onSettings: () => onOpen('/settings') }

  if (!items) return <p className="panel-row panel-quiet">Reading…</p>
  const newestFirst = [...items].sort((a, b) => Date.parse(b.since) - Date.parse(a.since))

  return (
    <>
      <Typography variant="body-sm" role="alert" className="panel-failure">
        {failure}
      </Typography>
      <ul className="panel-list">
        {newestFirst.map((item) => (
          <Row
            key={item.id}
            item={item}
            changed={changed}
            onOpen={onOpen}
            onAsk={setAsked}
            onReference={(url) => void attempt(() => openGitHub(url, () => void queryClient.invalidateQueries()))}
          />
        ))}
      </ul>
      {asked?.kind === 'merge' && <MergeDialog {...asked} {...dialog} />}
      {asked && asked.kind !== 'merge' && <QueueDialog host={host} {...asked} {...dialog} />}
    </>
  )
}

function Row({
  item,
  changed,
  onOpen,
  onAsk,
  onReference,
}: {
  item: InboxItem
  changed: RefObject<number>
  onOpen: (route: string) => void
  onAsk: (asked: Asked) => void
  onReference: (url: string) => void
}) {
  const route = entryOf(item)
  const [action, ...further] = item.actions
  const ref = item.pullRequest ?? item.issue
  const executionId = item.type === 'decision_to_make' ? item.executionId : undefined
  const asked = useExecution(executionId).data?.question
  const question = asked?.kind === 'question' ? asked : undefined
  // The words come from the read that gives the options and their id, or a press answers a question the row does not show.
  const title = question?.text ?? item.headline ?? item.title
  const answer = useAnswerQuestion()
  const sendAnswer = useSend(answer)
  useLayoutEffect(() => {
    const mark = () => {
      changed.current = performance.now()
    }
    mark()
    return mark
  }, [changed, question?.id])

  const { pullRequest, headCommit, issue } = item
  const mergeable = (action?.kind === 'merge' || action?.kind === 'review_release') && action.confirm
  const fixable = pullRequest && headCommit ? further.find((each) => each.kind === 'send_for_fixes') : undefined
  const fixes = useSendForFixes()
  const sendFixes = useSend(fixes)
  const queueable = further.filter((each) => each.confirm && (each.kind === 'queue' || each.kind === 'allow_passes'))

  return (
    <li className="panel-row panel-item">
      <div className="panel-item-text">
        <p className={`panel-type panel-type-${item.state}`}>
          {marks[item.state]}
          {item.typeLabel}
        </p>
        <p className="panel-name">{title}</p>
        <p className="panel-quiet">
          {ref ? (
            // No href: the webview's context menu can follow one, past the host's check of the address.
            <Link as="button" type="button" className="panel-link" onClick={() => onReference(ref.url)}>
              {ref.repository}#{ref.number}
            </Link>
          ) : (
            item.repository
          )}
          , {item.reason}
        </p>
      </div>
      {!question && route && action && (
        <div className="panel-item-actions">
          <Button
            variant="secondary"
            aria-label={`${action.label}: ${title}`}
            onClick={({ currentTarget: opener }) =>
              mergeable && pullRequest && headCommit
                ? onAsk({ kind: 'merge', pullRequest, headCommit, opener })
                : onOpen(route)
            }
          >
            {action.label}
          </Button>
          {issue &&
            queueable.map(({ kind, label }) => (
              <Button
                key={kind}
                variant="secondary"
                aria-label={`${label}: ${title}`}
                onClick={({ currentTarget: opener }) =>
                  onAsk({ kind: kind === 'queue' ? kind : 'allow_passes', issue, opener })
                }
              >
                {label}
              </Button>
            ))}
          {fixable && pullRequest && headCommit && (
            <Button
              variant="secondary"
              aria-label={`${fixable.label}: ${title}`}
              aria-disabled={fixes.isPending}
              onClick={() => sendFixes({ repository: pullRequest.repository, number: pullRequest.number, headCommit })}
            >
              {fixable.label}
            </Button>
          )}
        </div>
      )}
      {question && executionId && (
        <div className="panel-options">
          {question.options.map((option, index) => {
            const label = index === question.recommended ? `${option.label} (recommended)` : option.label
            return (
              <Button
                key={`${question.id} ${option.label}`}
                variant="secondary"
                aria-label={`${label}: ${title}`}
                aria-disabled={answer.isPending}
                onClick={() => {
                  if (performance.now() - changed.current < settlingMs) return
                  sendAnswer({ executionId, questionId: question.id, option: index })
                }}
              >
                {label}
              </Button>
            )
          })}
          {route && (
            <Button variant="secondary" aria-label={`${inWindow}: ${title}`} onClick={() => onOpen(route)}>
              {inWindow}
            </Button>
          )}
        </div>
      )}
      {(executionId || fixable) && (
        <Refusal error={answer.error ?? fixes.error} onSettings={() => onOpen('/settings')} />
      )}
    </li>
  )
}
