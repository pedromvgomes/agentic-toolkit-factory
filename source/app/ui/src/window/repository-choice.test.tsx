import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import type { components } from '../api/contract.ts'
import { browserHost } from '../host/index.ts'
import type { Choice } from './choice.ts'
import { RepositoryChoice } from './repository-choice.tsx'
import { useRepositoryChoice } from './use-repository-choice.ts'

const covered = ['o/a', 'o/b', 'o/c'].map(
  (repository) => ({ repository, covered: true, needsYou: 0 }) as components['schemas']['Repository'],
)

/** The control with its menu open. What it is given as kept changes only through `keep`. */
async function openMenu(kept: Choice) {
  const setRepositories = vi.fn(async (_names: Choice, _mockData: boolean) => {})
  const host = { ...browserHost(), setRepositories }
  const onStateChange = vi.fn()
  function Control({ choice }: { choice: Choice }) {
    const saving = useRepositoryChoice(host, false, choice, onStateChange)
    return <RepositoryChoice kept={choice} covered={covered} chosen={choice} elsewhere={0} {...saving} />
  }
  const { rerender } = render(<Control choice={kept} />)
  await userEvent.click(screen.getByRole('button'))
  await screen.findByRole('dialog', { name: 'Choose repositories' })
  return { setRepositories, onStateChange, keep: (choice: Choice) => rerender(<Control choice={choice} />) }
}

/** Whether all, a, b and c are ticked. */
const boxes = () => screen.getAllByRole<HTMLInputElement>('checkbox').map(({ checked }) => checked)
const press = (name: string) => userEvent.click(screen.getByRole('checkbox', { name: `${name}, 0 need you` }))
const failure = 'The settings could not be saved.'
const expectFailure = () => waitFor(() => expect(screen.getByRole('alert').textContent).toBe(failure))

test('a kept choice that changes without a press is shown, and the next press starts from it', async () => {
  const { setRepositories, keep } = await openMenu(null)

  keep(['o/b'])

  expect(boxes()).toEqual([false, false, true, false])
  await press('c')
  expect(setRepositories).toHaveBeenLastCalledWith(['o/b', 'o/c'], false)
})

test('a press that cannot be saved goes back to a kept choice that changed without a press', async () => {
  const { setRepositories, keep } = await openMenu(null)
  keep(['o/b'])
  setRepositories.mockRejectedValueOnce(new Error(failure))

  await press('c')

  await expectFailure()
  expect(boxes()).toEqual([false, false, true, false])
})

test('a saved press stays shown before the kept choice is read again', async () => {
  const { onStateChange } = await openMenu(null)

  await press('a')

  await waitFor(() => expect(onStateChange).toHaveBeenCalledTimes(1))
  expect(boxes()).toEqual([false, false, true, true])
})

test('a press that cannot be saved asks for no read of the kept choice', async () => {
  const { setRepositories, onStateChange } = await openMenu(null)
  await press('a')
  await waitFor(() => expect(onStateChange).toHaveBeenCalledTimes(1))
  setRepositories.mockRejectedValueOnce(new Error(failure))

  await press('b')

  await expectFailure()
  await waitFor(() => expect(boxes()).toEqual([false, false, true, true]))
  expect(onStateChange).toHaveBeenCalledTimes(1)
})
