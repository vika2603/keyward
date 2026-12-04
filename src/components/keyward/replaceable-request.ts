import { useMemo, useRef } from "react"

/** A request this soon after the one that waits is a double click, not a wish to ask again. */
const ASK_AGAIN_AFTER_MS = 1000

/**
 * Tells apart the requests of a control that may be used again while its request waits. A Passwords
 * read waits for Touch ID, and macOS does not report a prompt the user dismissed: the read waits
 * on, and asking again, which replaces it, is the only way on. `begin` gives the new request its
 * token, or null for a double click; `end` tells whether the request that ended is still the one
 * waited for, which one replaced meanwhile is not.
 */
export function useReplaceableRequest(): {
  begin: () => number | null
  end: (token: number) => boolean
} {
  const latest = useRef(0)
  const waitingSince = useRef<number | null>(null)
  return useMemo(
    () => ({
      begin: () => {
        const now = Date.now()
        const isDoubleClick =
          waitingSince.current !== null &&
          now - waitingSince.current < ASK_AGAIN_AFTER_MS
        if (isDoubleClick) return null
        waitingSince.current = now
        latest.current += 1
        return latest.current
      },
      end: (token) => {
        if (token !== latest.current) return false
        waitingSince.current = null
        return true
      },
    }),
    [],
  )
}
