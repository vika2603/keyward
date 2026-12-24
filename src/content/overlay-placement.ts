import { composedParent } from "./deep-dom"
import { isInTopLayer } from "./popover"

/** A box in the window, in CSS pixels. */
interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** The styles that place an overlay: `absolute` on the page or `fixed` in the window. */
interface Placement {
  position: "absolute" | "fixed"
  left: string
  top: string
}

/** Whether the element moves as the page scrolls, which a fixed or sticky box around it prevents. */
function scrollsWithPage(element: Element): boolean {
  let current: Element | null = element
  while (current) {
    const { position } = getComputedStyle(current)
    if (position === "fixed" || position === "sticky") return false
    current = current.assignedSlot ?? composedParent(current)
  }
  return true
}

/** Whether the window shows the whole box. On the page, one that sticks out could add scrollbars. */
function isFullyInView({ left, top, width, height }: Box): boolean {
  const { clientWidth, clientHeight } =
    document.scrollingElement ?? document.documentElement
  return (
    left >= 0 &&
    top >= 0 &&
    left + width <= clientWidth &&
    top + height <= clientHeight
  )
}

/** An element's box in the coordinates of an overlay placed at `position`. */
export function boxAt(position: string, element: Element): DOMRect {
  const box = element.getBoundingClientRect()
  if (position !== "absolute") return box
  return new DOMRect(box.x + scrollX, box.y + scrollY, box.width, box.height)
}

/**
 * Places `overlay`, or an element in it, at a box in the window beside `field`. Where it can, it goes
 * on the page, which then moves it together with the field: macOS stretches a page past its edge
 * without an event or a changed coordinate that a script could follow. This takes the top layer,
 * where absolute positions count from the page's origin whatever the overlay is mounted in.
 */
export function placeBeside(
  field: Element,
  box: Box,
  overlay: HTMLElement,
): Placement {
  // Under CSS zoom the scroll offset would be scaled along with the place in the window.
  const isUnscaled = overlay.currentCSSZoom === 1
  const onPage =
    isUnscaled &&
    isInTopLayer(overlay) &&
    isFullyInView(box) &&
    scrollsWithPage(field)
  const left = onPage ? box.left + scrollX : box.left
  const top = onPage ? box.top + scrollY : box.top
  return {
    position: onPage ? "absolute" : "fixed",
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
  }
}
