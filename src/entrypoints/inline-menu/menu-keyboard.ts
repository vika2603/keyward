import { type RefObject, useEffect, useRef } from "react"
import { callOverlay, onOverlayFocus } from "@/components/keyward/overlay-frame"

/** The menu's items, in the order the keyboard moves through them. */
export function menuRows(card: HTMLElement | null): HTMLButtonElement[] {
  return [
    ...(card?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]') ??
      []),
  ]
}

/**
 * Where `key` moves the focus from row `index` of `count` rows, with -1 for no focused row: the row
 * to focus, the page's field the menu belongs to, or null when the key moves nothing and keeps its
 * default action. ArrowUp from the top row or in an empty menu goes back to the field.
 */
export function nextRowIndex(
  key: string,
  index: number,
  count: number,
): number | "field" | null {
  const onRow = index >= 0
  switch (key) {
    case "Home":
      return onRow ? 0 : null
    case "End":
      return onRow ? count - 1 : null
    case "ArrowDown":
      if (count === 0) return null
      return onRow ? Math.min(index + 1, count - 1) : 0
    case "ArrowUp":
      if (count === 0 || index === 0) return "field"
      return onRow ? index - 1 : count - 1
    default:
      return null
  }
}

/**
 * Whether the key is a Tab that closes the menu: from a row or the filter it would leave the menu
 * open behind the focus, while elsewhere, as in the confirmation before filling a page without
 * HTTPS, it moves on.
 */
function closesOnTab(
  key: string,
  focused: Element | null,
  onRow: boolean,
): boolean {
  return key === "Tab" && (onRow || focused instanceof HTMLInputElement)
}

/** Moves the focus between the rows and the field, or closes the menu, for a key pressed in it. */
function handleMenuKey(event: KeyboardEvent, card: HTMLElement | null): void {
  if (event.isComposing) return
  const rows = menuRows(card)
  const focused = document.activeElement
  const index =
    focused instanceof HTMLButtonElement ? rows.indexOf(focused) : -1
  if (event.key === "Escape" || closesOnTab(event.key, focused, index >= 0)) {
    event.preventDefault()
    void callOverlay("menu.close", { focusField: true }).catch(() => {})
    return
  }
  const next = nextRowIndex(event.key, index, rows.length)
  if (next === null) return
  event.preventDefault()
  if (next !== "field") {
    rows[next]?.focus()
    return
  }
  rows[index]?.blur()
  void callOverlay("menu.focusField", {}).catch(() => {})
}

/** The row the keyboard enters the menu on: the likeliest login while it is listed, else the top one. */
function entryRow(
  card: HTMLElement | null,
  likeliest: string | undefined,
): HTMLButtonElement | undefined {
  const rows = menuRows(card)
  const known =
    likeliest !== undefined &&
    rows.find((row) => row.dataset.loginId === likeliest)
  return known || rows[0]
}

/**
 * Focuses a row when the content script hands focus here on ArrowDown (proven by the session token,
 * so a page calling `iframe.focus()` selects nothing), moves between the rows with the arrow keys,
 * Home and End, and returns focus to the field on Escape or ArrowUp from the top row. The row is
 * the one of the login `likeliest` names, which can stand further down, or the top one. Tab and
 * Shift+Tab from a row or the filter close the menu and return focus to the field: the rows take no
 * Tab stops, and Tab would otherwise leave the menu open behind the focus.
 */
export function useMenuKeyboard(
  card: RefObject<HTMLElement | null>,
  ready: boolean,
  likeliest: string | undefined,
): void {
  const pendingFocus = useRef(false)

  useEffect(() => {
    if (!ready || !pendingFocus.current) return
    pendingFocus.current = false
    const entry = entryRow(card.current, likeliest)
    if (entry) entry.focus()
    else void callOverlay("menu.focusField", {}).catch(() => {})
  }, [card, ready, likeliest])

  useEffect(() => {
    return onOverlayFocus(() => {
      // The rows already exist for layout before the browser reports visibility.
      // Moving focus then would make a fast Enter look actionable but reject it.
      const entry = ready && entryRow(card.current, likeliest)
      if (entry) {
        pendingFocus.current = false
        entry.focus()
      } else {
        pendingFocus.current = true
      }
    })
  }, [card, ready, likeliest])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => handleMenuKey(event, card.current)
    addEventListener("keydown", onKey)
    return () => removeEventListener("keydown", onKey)
  }, [card])
}
