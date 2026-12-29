import { toast } from '@vipengele/react-ui'
import { useCallback, useEffect, useRef } from 'react'
import type { Host } from '../host/index.ts'

/**
 * Opens an address on GitHub, and calls `back` once the maintainer is back: at the window's next focus,
 * or at once when nothing was opened, which a short message then says. Rejects as the host does.
 */
export function useOpenGitHub(host: Host) {
  // Aborted when the screen goes, so that no focus calls back into it.
  const shown = useRef<AbortController>(null)
  useEffect(() => {
    const controller = new AbortController()
    shown.current = controller
    return () => controller.abort()
  }, [])

  return useCallback(
    async (address: string, back: () => void) => {
      const signal = shown.current?.signal
      if (await host.openGitHub(address)) {
        window.addEventListener('focus', back, { once: true, signal })
      } else {
        toast('On mock data, GitHub is not opened.', { id: 'github-not-opened' })
        back()
      }
    },
    [host],
  )
}
