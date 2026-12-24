import { memo, type ReactNode } from "react"

/** Draws anew only with content that is ready, and otherwise stays as last drawn. */
const LastReady = memo(
  ({ ready, children }: { ready: boolean; children: ReactNode }) =>
    ready ? children : null,
  (_, next) => !next.ready,
)

/**
 * Keeps its last content on screen while the next loads, so that a quick reply replaces it without
 * a blank in between. What is no longer current stays out of reach of the pointer and the keyboard.
 * Nothing shows until the first content is ready.
 */
export function HeldContent({
  ready,
  children,
}: {
  ready: boolean
  /** Ignored until `ready`. */
  children: ReactNode
}) {
  return (
    <div className="contents" inert={!ready}>
      <LastReady ready={ready}>{children}</LastReady>
    </div>
  )
}
