import { isRecord } from "./guards"

/**
 * The save prompt card's width in CSS pixels. The content script sizes the prompt's frame from it
 * and the prompt page sizes its card, so the two must agree.
 */
export const PROMPT_WIDTH = 340

/** One message from the content script to its overlay frame. */
interface OverlayFields {
  keywardOverlay: string
  keywardOverlayFocus: string
  keywardOverlayQuery: { token: string; query: string; requested?: boolean }
  keywardMenuSize: { token: string; maxHeight: number }
  keywardOverlayMoved: 1
}

export type OverlayMessage = {
  [Key in keyof OverlayFields]: Pick<OverlayFields, Key>
}[keyof OverlayFields]

/** One frame has one parent and one token for its lifetime, including before React mounts. */
export class OverlayChannel {
  private readonly ready = Promise.withResolvers<string>()
  readonly token = this.ready.promise
  private currentToken: string | null = null
  private query = { value: "", requested: false }
  private readonly listeners = {
    query: new Set<() => void>(),
    focus: new Set<() => void>(),
    moved: new Set<() => void>(),
  }

  constructor(
    private readonly host: Window,
    private readonly setHeight: (height: number) => void,
  ) {}

  readonly getQuery = () => this.query

  subscribe(event: keyof typeof this.listeners, listener: () => void) {
    const listeners = this.listeners[event]
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  readonly receive = (event: MessageEvent<unknown>) => {
    if (event.source !== this.host || !isRecord(event.data)) return
    const message: Partial<Record<keyof OverlayFields, unknown>> = event.data
    // Movement invalidates a pending click even while the frame is still loading.
    if (message.keywardOverlayMoved === 1) {
      for (const listener of this.listeners.moved) listener()
      return
    }
    if (this.currentToken === null) {
      if (typeof message.keywardOverlay === "string") {
        this.currentToken = message.keywardOverlay
        this.ready.resolve(this.currentToken)
      }
      return
    }
    if (message.keywardOverlayFocus === this.currentToken) {
      for (const listener of this.listeners.focus) listener()
      return
    }
    const filter = message.keywardOverlayQuery
    if (
      isRecord(filter) &&
      filter.token === this.currentToken &&
      typeof filter.query === "string"
    ) {
      this.query = { value: filter.query, requested: filter.requested === true }
      for (const listener of this.listeners.query) listener()
      return
    }
    const size = message.keywardMenuSize
    if (!isRecord(size) || size.token !== this.currentToken) return
    const height = size.maxHeight
    if (typeof height === "number" && Number.isFinite(height) && height >= 0)
      this.setHeight(height)
  }
}
