import {
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useSyncExternalStore,
} from "react"
import { type BackgroundApi, callBackground } from "@/background/api"
import { OverlayChannel } from "@/lib/overlay-protocol"

// The host posts the initial query right after the token, often before React renders.
const channel = new OverlayChannel(parent, (height) => {
  document.documentElement.style.setProperty("--menu-max-height", `${height}px`)
})
addEventListener("message", channel.receive)

const subscribeToQuery = (listener: () => void) =>
  channel.subscribe("query", listener)

/** Keep the field filter and an explicit request to show empty results in sync. */
export function useFieldQuery() {
  return useSyncExternalStore(subscribeToQuery, channel.getQuery)
}

/** Focus from the host's ArrowDown, as distinct from a page calling iframe.focus(). */
export function onOverlayFocus(onFocus: () => void): () => void {
  return channel.subscribe("focus", onFocus)
}

type OverlayRequest = {
  [K in keyof BackgroundApi]: BackgroundApi[K]["payload"] extends {
    token: string
  }
    ? K
    : never
}[keyof BackgroundApi]

/** Sends an overlay request with the session token, which the background requires. */
export async function callOverlay<K extends OverlayRequest>(
  type: K,
  payload: Omit<BackgroundApi[K]["payload"], "token">,
): Promise<BackgroundApi[K]["result"]> {
  return callBackground(type, {
    ...payload,
    token: await channel.token,
  } as BackgroundApi[K]["payload"])
}

/**
 * Reports the height of an overlay's card to the page that hosts the frame. `shown` tells when the
 * card element exists; the observer starts then.
 */
export function useReportHeight(
  ref: RefObject<HTMLElement | null>,
  shown: boolean,
  report: (height: number) => void,
  minHeight = 0,
): void {
  const reportHeight = useEffectEvent(report)
  useEffect(() => {
    const element = ref.current
    if (!shown || !element) return
    let last = -1
    const measure = () => {
      const next = Math.max(
        minHeight,
        Math.ceil(element.getBoundingClientRect().height),
      )
      if (next !== last) {
        last = next
        reportHeight(next)
      }
    }
    // Chrome skips rendering updates, ResizeObserver included, while the host holds the frame
    // hidden at height 0; re-measuring on DOM changes and when the frame itself resizes catches
    // anything rendered before the frame became visible.
    measure()
    const resizeObserver = new ResizeObserver(measure)
    resizeObserver.observe(element)
    const mutationObserver = new MutationObserver(measure)
    mutationObserver.observe(element, { childList: true, subtree: true })
    addEventListener("resize", measure)
    return () => {
      resizeObserver.disconnect()
      mutationObserver.disconnect()
      removeEventListener("resize", measure)
    }
  }, [ref, shown, minHeight])
}

/** How long the frame must stay plainly visible, and in place, before a click on it counts. */
const SETTLE_MS = 500
/** Shorter for the menu, which opens where the user is about to click and fills only this page. */
export const MENU_SETTLE_MS = 250

/** Keyboard focus can enter a visible menu before pointer actions become available. */
export type OverlayVisibility = "hidden" | "settling" | "settled"

/** The click being handled: whether a key pressed it, and what held the focus then. */
interface Activation {
  byKeyboard: boolean
  focused: Element | null
}

/** Drops a keyboard activation that waits for the frame to settle; `refused` tells the user. */
type CancelWait = (refused: boolean) => void

/**
 * Runs `action` for the click being handled when it counts, and calls `onRefused` when the frame
 * turns it away.
 */
type ClickGuard = (action: () => void, onRefused: () => void) => void

/**
 * Returns a guard for actions taken on clicks in the element. A page can fade or cover the frame
 * (seen through IntersectionObserver v2) or move it under the pointer just before a click
 * (reported by the content script); either way a click counts only after the frame has been
 * visible and still for a moment. A key press on the frame's focused control, which the page
 * cannot send into the frame, waits for that moment instead when the frame is visible as the key
 * is pressed; it is dropped if the frame hides or moves, or the focus leaves that control, first.
 */
export function useClickGuard(
  ref: RefObject<HTMLElement | null>,
  shown: boolean,
  onVisibilityChange?: (state: OverlayVisibility) => void,
  settleMs = SETTLE_MS,
): ClickGuard {
  const since = useRef<number | null>(null)
  const activation = useRef<Activation | null>(null)
  const cancelWait = useRef<CancelWait | null>(null)
  useEffect(() => {
    const element = ref.current
    if (!shown || !element) return
    // A capture listener on the element runs before React's handlers, and a submit runs in the
    // same task as the click that caused it, so the record lasts until that task ends.
    let clearTimer: ReturnType<typeof setTimeout> | undefined
    const onClick = (event: MouseEvent) => {
      activation.current = {
        byKeyboard: event.detail === 0,
        focused: document.activeElement,
      }
      clearTimeout(clearTimer)
      clearTimer = setTimeout(() => {
        activation.current = null
      })
    }
    element.addEventListener("click", onClick, { capture: true })
    const refresh = watchSettlement(since, settleMs, onVisibilityChange)
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const visible = (entry as { isVisible?: boolean }).isVisible === true
          refresh(visible ? (since.current ?? performance.now()) : null)
          if (!visible) cancelWait.current?.(true)
        }
      },
      // trackVisibility and delay are not in TypeScript's DOM types yet.
      {
        threshold: [0],
        trackVisibility: true,
        delay: 100,
      } as IntersectionObserverInit,
    )
    observer.observe(element)
    const stopWatchingMoves = channel.subscribe("moved", () => {
      if (since.current === null) return
      refresh(performance.now())
      cancelWait.current?.(true)
    })
    return () => {
      element.removeEventListener("click", onClick, { capture: true })
      clearTimeout(clearTimer)
      activation.current = null
      observer.disconnect()
      refresh(null)
      stopWatchingMoves()
      cancelWait.current?.(false)
    }
  }, [ref, shown, onVisibilityChange, settleMs])

  return useCallback<ClickGuard>(
    (action, onRefused) => {
      cancelWait.current?.(false)
      const visibleSince = since.current
      if (visibleSince === null) {
        onRefused()
        return
      }
      const remainingMs = visibleSince + settleMs - performance.now()
      if (remainingMs <= 0) {
        action()
        return
      }
      const current = activation.current
      if (!current?.byKeyboard) {
        onRefused()
        return
      }
      cancelWait.current = waitToSettle(remainingMs, current.focused, action, {
        onRefused,
        onEnd: () => {
          cancelWait.current = null
        },
      })
    },
    [settleMs],
  )
}

/** Keep the menu's loading state on the same clock as the guard. Never queue a pointer click. */
function watchSettlement(
  since: { current: number | null },
  settleMs: number,
  notify?: (state: OverlayVisibility) => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const check = () => {
    if (!notify || since.current === null) return
    const remaining = since.current + settleMs - performance.now()
    if (remaining <= 0) notify("settled")
    else timer = setTimeout(check, Math.ceil(remaining))
  }
  return (start: number | null) => {
    if (start === since.current) return
    clearTimeout(timer)
    since.current = start
    notify?.(start === null ? "hidden" : "settling")
    check()
  }
}

/**
 * Runs `action` after `delayMs` unless the focus leaves `focused` first; the guard cancels the wait
 * when the frame hides or moves.
 */
function waitToSettle(
  delayMs: number,
  focused: Element | null,
  action: () => void,
  { onRefused, onEnd }: { onRefused: () => void; onEnd: () => void },
): CancelWait {
  const stop = () => {
    clearTimeout(timer)
    focused?.removeEventListener("blur", stop)
    onEnd()
  }
  const timer = setTimeout(() => {
    stop()
    action()
  }, delayMs)
  focused?.addEventListener("blur", stop)
  return (refused) => {
    stop()
    if (refused) onRefused()
  }
}
