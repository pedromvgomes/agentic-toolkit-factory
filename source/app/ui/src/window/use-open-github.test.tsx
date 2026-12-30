import { act, render, renderHook, screen } from '@testing-library/react'
import { ToastRegion } from '@vipengele/react-ui'
import { expect, test, vi } from 'vitest'
import { browserHost, type Host } from '../host/index.ts'
import { useOpenGitHub } from './use-open-github.ts'

const address = 'https://github.com/a/b'
const focus = () => act(() => void window.dispatchEvent(new Event('focus')))

function hook(openGitHub: Host['openGitHub']) {
  const host = { ...browserHost(), openGitHub: vi.fn(openGitHub) }
  render(<ToastRegion />)
  return { host, ...renderHook(() => useOpenGitHub(host)) }
}

test('the maintainer is back at the next focus of the window, once', async () => {
  const { host, result } = hook(async () => true)
  const back = vi.fn()

  await act(() => result.current(address, back))
  expect(host.openGitHub).toHaveBeenCalledWith(address)
  expect(back).not.toHaveBeenCalled()

  focus()
  focus()
  expect(back).toHaveBeenCalledOnce()
  expect(screen.queryByText('On mock data, GitHub is not opened.')).toBeNull()
})

test('when nothing is opened the maintainer is back at once, and a message says why', async () => {
  const { result } = hook(async () => false)
  const back = vi.fn()

  await act(() => result.current(address, back))

  expect(back).toHaveBeenCalledOnce()
  expect((await screen.findAllByText('On mock data, GitHub is not opened.')).length).toBeGreaterThan(0)
})

test('a screen that has gone is not called back', async () => {
  const { result, unmount } = hook(async () => true)
  const back = vi.fn()
  await act(() => result.current(address, back))

  unmount()
  focus()

  expect(back).not.toHaveBeenCalled()
})

test('an address the host refuses rejects, and nothing is called back', async () => {
  const { result } = hook(async () => {
    throw new Error('Refused.')
  })
  const back = vi.fn()

  await expect(result.current('http://github.com/a', back)).rejects.toThrow('Refused.')
  focus()

  expect(back).not.toHaveBeenCalled()
})
