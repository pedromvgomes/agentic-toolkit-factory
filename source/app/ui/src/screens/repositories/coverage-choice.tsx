import { RadioButton, RadioGroup, Typography } from '@vipengele/react-ui'
import { useId } from 'react'

const choices = [
  {
    value: 'runs',
    name: 'Runs queued work',
    meaning: 'The Factory also starts the Backlog items queued there by itself.',
  },
  {
    value: 'lists',
    name: 'Lists only',
    meaning: 'Its Features, pull requests and findings appear here, and nothing starts without you.',
  },
]

interface CoverageChoiceProps {
  runsQueuedWork: boolean
  onChange: (runsQueuedWork: boolean) => void
}

/** Whether queued work runs in a repository, with what each choice means. */
export function CoverageChoice({ runsQueuedWork, onChange }: CoverageChoiceProps) {
  const id = useId()
  return (
    <RadioGroup
      aria-label="What the Factory does there"
      value={runsQueuedWork ? 'runs' : 'lists'}
      onChange={(value) => onChange(value === 'runs')}
    >
      {choices.map(({ value, name, meaning }) => (
        <div key={value}>
          <label className="repositories-option">
            <RadioButton value={value} aria-describedby={`${id}-${value}`} />
            {name}
          </label>
          <Typography variant="body-sm" color="secondary" className="repositories-meaning" id={`${id}-${value}`}>
            {meaning}
          </Typography>
        </div>
      ))}
    </RadioGroup>
  )
}
