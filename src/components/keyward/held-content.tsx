import { memo, type ReactNode } from "react"

interface HeldProps {
  ready: boolean
  /** A different account or page invalidates even an inert preview. */
  scope?: unknown
  children: ReactNode
}

const LastReady = memo(
  ({ ready, children }: HeldProps) => (ready ? children : null),
  (previous, next) => !next.ready && previous.scope === next.scope,
)

/**
 * Keeps its last content on screen while the next loads, so that a quick reply replaces it without
 * a blank in between. What is no longer current stays out of reach of the pointer and the keyboard.
 * Nothing shows until the first content is ready.
 */
export function HeldContent(props: HeldProps) {
  return (
    <div className="contents" inert={!props.ready}>
      <LastReady {...props} />
    </div>
  )
}
