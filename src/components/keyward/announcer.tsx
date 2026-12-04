import { useEffect, useRef, useSyncExternalStore } from "react"

/** How long an announcement stays in the region, so that reading the page later does not find it. */
const ANNOUNCEMENT_MS = 3000

interface Announcement {
  /** Tells apart two announcements of the same text, so the second is read as well. */
  id: number
  text: string
}

let current: Announcement | null = null
let lastText: string | null = null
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
  lastText = text
  publish({ id: (current?.id ?? 0) + 1, text })
  clearTimeout(clearTimer)
  clearTimer = setTimeout(() => publish(null), ANNOUNCEMENT_MS)
}

/** The text `announce` last had read out on this page; null before the first. */
export function lastAnnouncement(): string | null {
  return lastText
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
 * How long an overlay's frame shows before its first announcement, so that screen readers have
 * taken in the empty region before text arrives in it.
 */
const FIRST_ANNOUNCEMENT_DELAY_MS = 100

function subscribeToResize(listener: () => void): () => void {
  addEventListener("resize", listener)
  return () => removeEventListener("resize", listener)
}

/**
 * Announces `text` the first time it is not empty once the frame shows, as an overlay does when
 * its content first appears. The region comes from `Announcer`, rendered from the page's start. The
 * content script holds an overlay's frame at a height of 0 until the frame reports its own, and a
 * live region that already holds text when it appears is usually not read.
 */
export function AnnounceOnce({ text }: { text: string }) {
  const announced = useRef(false)
  const shows = useSyncExternalStore(subscribeToResize, () => innerHeight > 0)
  useEffect(() => {
    if (announced.current || !text || !shows) return
    const timer = setTimeout(() => {
      announced.current = true
      announce(text)
    }, FIRST_ANNOUNCEMENT_DELAY_MS)
    return () => clearTimeout(timer)
  }, [text, shows])
  return null
}
