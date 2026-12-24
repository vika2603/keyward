export function supportsPopover(element: HTMLElement): boolean {
  return typeof element.showPopover === "function"
}

/** Whether a `popover` element is in the browser's top layer now. */
export function isInTopLayer(element: HTMLElement): boolean {
  return supportsPopover(element) && element.matches(":popover-open")
}

/** Puts a `popover` element in the browser's top layer, above every z-index of the page. */
export function promotePopover(element: HTMLElement): void {
  if (!supportsPopover(element)) return
  try {
    if (!isInTopLayer(element)) element.showPopover()
  } catch {
    // Ignore when the element is disconnected or popover promotion is unavailable.
  }
}
