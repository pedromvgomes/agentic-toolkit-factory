import { Button, Typography } from '@vipengele/react-ui'
import { CircleCheck } from 'lucide-react'
import { useNavigate } from 'react-router'
import type { components } from '../../api/contract.ts'
import { counted } from './words.ts'

type Summary = components['schemas']['Summary']

/** The list's place when nothing needs the maintainer: how the line goes, and what there is to do. */
export function NothingWaiting({ summary }: { summary?: Summary }) {
  const navigate = useNavigate()

  return (
    <section className="floor-nothing" aria-labelledby="floor-nothing-heading">
      <CircleCheck size={40} aria-hidden="true" />
      <Typography variant="h4" as="h2" weight="bold" id="floor-nothing-heading">
        The line is running without you
      </Typography>
      <p className="floor-why">{textOf(summary)}</p>
      <div className="floor-nothing-actions">
        {/* Not orange: nothing here needs the maintainer. */}
        <Button variant="primary" aria-keyshortcuts="Meta+N" onClick={() => navigate('/new-work')}>
          New work
          <kbd aria-hidden="true">⌘N</kbd>
        </Button>
        <Button variant="secondary" onClick={() => navigate('/deferred-findings')}>
          Look at deferred findings
        </Button>
      </div>
    </section>
  )
}

/** Without the summary there are no figures to give. */
function textOf(summary?: Summary) {
  if (!summary) return 'Start something new.'
  const cratesAt = (name: string) => summary.stations.find(({ station }) => station === name)?.crates ?? []
  const built = cratesAt('build').filter((crate) => crate.state === 'running').length
  const reviewed = cratesAt('review').length
  const { red, amber, green } = summary.deferredFindings
  const findings = red + amber + green
  const line = `${counted(built, 'item')} ${built === 1 ? 'is' : 'are'} being built and ${counted(reviewed, 'pull request')} ${reviewed === 1 ? 'is' : 'are'} in review.`
  if (findings === 0) return `${line} Start something new.`
  const aside = findings === 1 ? 'the 1 finding' : `one of the ${findings} findings`
  return `${line} Start something new, or take on ${aside} that reviews put aside.`
}
