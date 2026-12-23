export function supportsPopover(element: HTMLElement): boolean {
  return typeof element.showPopover === "function"
}

/** Puts a `popover` element in the browser's top layer, above every z-index of the page. */
export function promotePopover(element: HTMLElement): void {
  if (!supportsPopover(element)) return
  try {
    if (!element.matches(":popover-open")) element.showPopover()
  } catch {
    // Ignore when the element is disconnected or popover promotion is unavailable.
  }
}
