import { useEffect, useRef } from "react"
import { announce, lastAnnouncement } from "@/components/keyward/announcer"

/** How long the menu's status stays the same after its query changes before it is read out. */
const SETTLE_MS = 500

/**
 * Reads out the menu's status again once it settles after the user changes what the menu is
 * narrowed by, its own filter or what the field holds, so that typing is not interrupted.
 * AnnounceOnce reads the first status as the menu shows, so until it has, the status is left to
 * it; a status the screen reader read out last is not read again.
 */
export function AnnounceFilterResult(props: { status: string; query: string }) {
  const settledQuery = useRef(props.query)
  useEffect(() => {
    if (!props.status || props.query === settledQuery.current) return
    const timer = setTimeout(() => {
      settledQuery.current = props.query
      const heard = lastAnnouncement()
      if (heard !== null && heard !== props.status) announce(props.status)
    }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [props.status, props.query])
  return null
}
