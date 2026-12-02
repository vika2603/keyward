import { type RefObject, useEffect, useRef } from "react"
import { callOverlay, onOverlayFocus } from "@/components/keyward/overlay-frame"

/** The rows of the menu that fill something, in the order the keyboard moves through them. */
export function menuRows(card: HTMLElement | null): HTMLButtonElement[] {
  return [
    ...(card?.querySelectorAll<HTMLButtonElement>("button[data-login]") ?? []),
  ]
}

/**
 * Focuses the first row when the content script hands focus here on ArrowDown (proven by the
 * session token, so a page calling `iframe.focus()` selects nothing), and returns focus to the
 * field on Escape or ArrowUp from the top row.
 */
export function useMenuKeyboard(
  card: RefObject<HTMLElement | null>,
  ready: boolean,
): void {
  const pendingFocus = useRef(false)

  useEffect(() => {
    if (!ready || !pendingFocus.current) return
    pendingFocus.current = false
    const first = menuRows(card.current)[0]
    if (first) first.focus()
    else void callOverlay("menu.focusField", {}).catch(() => {})
  }, [card, ready])

  useEffect(() => {
    return onOverlayFocus(() => {
      const first = menuRows(card.current)[0]
      if (first) {
        pendingFocus.current = false
        first.focus()
      } else {
        pendingFocus.current = true
      }
    })
  }, [card])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (event.key === "Escape") {
        event.preventDefault()
        void callOverlay("menu.close", { focusField: true }).catch(() => {})
        return
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
      const rows = menuRows(card.current)
      if (!rows.length) {
        if (event.key === "ArrowUp") {
          event.preventDefault()
          void callOverlay("menu.focusField", {}).catch(() => {})
        }
        return
      }
      event.preventDefault()
      const focused = document.activeElement
      const index =
        focused instanceof HTMLButtonElement ? rows.indexOf(focused) : -1
      if (event.key === "ArrowUp" && index === 0) {
        rows[0]?.blur()
        void callOverlay("menu.focusField", {}).catch(() => {})
        return
      }
      const step = event.key === "ArrowDown" ? 1 : -1
      const next =
        index < 0
          ? rows[step > 0 ? 0 : rows.length - 1]
          : rows[Math.min(Math.max(index + step, 0), rows.length - 1)]
      next?.focus()
    }
    addEventListener("keydown", onKey)
    return () => removeEventListener("keydown", onKey)
  }, [card])
}
