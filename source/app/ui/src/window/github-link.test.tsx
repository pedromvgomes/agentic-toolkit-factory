import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastRegion } from '@vipengele/react-ui'
import { expect, test, vi } from 'vitest'
import { browserHost, type Host } from '../host/index.ts'
import { GitHubLink } from './github-link.tsx'

const to = { repository: 'o/a', number: 7, url: 'https://github.com/o/a/issues/7' }

function renderLink(openGitHub: Host['openGitHub']) {
  const host = { ...browserHost(), openGitHub: vi.fn(openGitHub) }
  render(
    <>
      <GitHubLink host={host} to={to} covered={['o/a']} />
      <ToastRegion />
    </>,
  )
  return host
}

test('the link is named by repository and number, has no address of its own, and the host opens it', async () => {
  const host = renderLink(async () => true)
  const link = screen.getByRole('button', { name: 'a#7' })
  expect(link.getAttribute('type')).toBe('button')
  expect(link.getAttribute('href')).toBeNull()
  expect(screen.queryByRole('link')).toBeNull()

  await userEvent.click(link)

  expect(host.openGitHub).toHaveBeenCalledExactlyOnceWith(to.url)
})

test('an address the host refuses says why', async () => {
  renderLink(async () => {
    throw new Error('Refused.')
  })

  await userEvent.click(screen.getByRole('button', { name: 'a#7' }))

  expect((await screen.findAllByText('Refused.')).length).toBeGreaterThan(0)
})
