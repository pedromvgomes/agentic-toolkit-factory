import { useState } from 'react'

/** Runs a call of the host, keeping the reason it failed for the screen to show. Answers whether it worked. */
export function useHostCall() {
  const [failure, setFailure] = useState('')

  async function attempt(call: () => Promise<void>) {
    // Emptied first, so that the same reason is announced again.
    setFailure('')
    try {
      await call()
      return true
    } catch (error) {
      setFailure((error as Error).message)
      return false
    }
  }

  return [failure, attempt] as const
}
