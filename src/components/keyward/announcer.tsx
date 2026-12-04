import { useEffect, useRef, useSyncExternalStore } from "react"

/** How long an announcement stays in the region, so that reading the page later does not find it. */
const ANNOUNCEMENT_MS = 3000

interface Announcement {
  /** Tells apart two announcements of the same text, so the second is read as well. */
  id: number
  text: string
}

let current: Announcement | null = null
let clearTimer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function publish(next: Announcement | null): void {
  current = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Has a screen reader read out a short message, such as that a copy went through. */
export function announce(text: string): void {
  publish({ id: (current?.id ?? 0) + 1, text })
  clearTimeout(clearTimer)
  clearTimer = setTimeout(() => publish(null), ANNOUNCEMENT_MS)
}

/** The hidden region that `announce` writes to; a page that announces renders it once. */
export function Announcer() {
  const announcement = useSyncExternalStore(subscribe, () => current)
  return (
    <div role="status" aria-live="polite" className="sr-only">
      {announcement && <span key={announcement.id}>{announcement.text}</span>}
    </div>
  )
}

/**
 * Announces `text` the first time it is not empty, as a frame does when its content first shows.
 * The region comes from `Announcer`, rendered from the page's start: a live region that already
 * holds text when it appears is usually not read.
 */
export function AnnounceOnce({ text }: { text: string }) {
  const announced = useRef(false)
  useEffect(() => {
    if (announced.current || !text) return
    announced.current = true
    announce(text)
  }, [text])
  return null
}
