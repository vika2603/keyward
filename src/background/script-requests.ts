import { storage } from "wxt/utils/storage"

/** How long a page's script requests are watched once the user acts on its login form. */
export const WATCH_MS = 2 * 60_000
/** How long a worker that just started watches, unless a login form asks for more. */
export const WATCH_AFTER_START_MS = 5000

/** Until when requests are watched, for a worker that starts again before the login is sent. */
const watchedUntilItem = storage.defineItem<number>(
  "session:scriptRequests.until",
  { fallback: 0 },
)

const FILTER: Browser.webRequest.RequestFilter = {
  urls: ["http://*/*", "https://*/*"],
  types: ["xmlhttprequest"],
}

export interface ScriptRequestHandlers {
  onBeforeRequest: (
    details: Browser.webRequest.OnBeforeRequestDetails,
  ) => undefined
  onCompleted: (details: Browser.webRequest.OnCompletedDetails) => void
  onErrorOccurred: (details: Browser.webRequest.OnErrorOccurredDetails) => void
}

/**
 * Watches the requests that pages' scripts send, only while a login may be submitted: each such
 * request in any tab would otherwise start the service worker or keep it running.
 *
 * Chrome keeps a listener registered after its worker stopped, and only the same listener added
 * again can be removed. So a worker adds them as it starts and removes them soon after.
 */
export class ScriptRequests {
  private timer: ReturnType<typeof setTimeout> | undefined
  private until = 0
  private watching = false

  constructor(private readonly handlers: ScriptRequestHandlers) {
    this.watchUntil(Date.now() + WATCH_AFTER_START_MS)
    void watchedUntilItem
      .getValue()
      .then((until) => this.watchUntil(until))
      .catch(() => {})
  }

  /** The user acts on a login form, so a page may send a login from now on. */
  watch(): void {
    const until = Date.now() + WATCH_MS
    this.watchUntil(until)
    void watchedUntilItem.setValue(until).catch(() => {})
  }

  private watchUntil(until: number): void {
    if (until <= this.until) return
    this.until = until
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.stop(), until - Date.now())
    if (this.watching) return
    this.watching = true
    const { webRequest } = browser
    webRequest.onBeforeRequest.addListener(
      this.handlers.onBeforeRequest,
      FILTER,
    )
    webRequest.onCompleted.addListener(this.handlers.onCompleted, FILTER)
    webRequest.onErrorOccurred.addListener(
      this.handlers.onErrorOccurred,
      FILTER,
    )
  }

  private stop(): void {
    this.watching = false
    const { webRequest } = browser
    webRequest.onBeforeRequest.removeListener(this.handlers.onBeforeRequest)
    webRequest.onCompleted.removeListener(this.handlers.onCompleted)
    webRequest.onErrorOccurred.removeListener(this.handlers.onErrorOccurred)
  }
}
