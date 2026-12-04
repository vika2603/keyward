import { useEffect, useRef } from "react"
import { announce } from "@/components/keyward/announcer"

/** How long the menu's status stays the same after its query changes before it is read out. */
const SETTLE_MS = 500

/**
 * Reads out the menu's status again once it settles after the user changes what the menu is
 * narrowed by, its own filter or what the field holds, so that typing is not interrupted.
 * AnnounceOnce reads the first status as the menu shows; a status the last change already read
 * out is not read again.
 */
export function AnnounceFilterResult({
  status,
  query,
}: {
  status: string
  query: string
}) {
  const announced = useRef({ query, status: "" })
  useEffect(() => {
    if (!status || query === announced.current.query) return
    const timer = setTimeout(() => {
      const repeated = status === announced.current.status
      announced.current = { query, status }
      if (!repeated) announce(status)
    }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [status, query])
  return null
}
