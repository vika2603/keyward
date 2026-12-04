/** How long a hand-back waits for its focusin before the mark lapses. */
const HAND_BACK_MS = 200

/**
 * Gives the focus back to an element of the page from one of Keyward's overlays. The browser
 * reports that move as a trusted focusin like the user's own, which would open a field's menu
 * again; the mark tells it apart for that one focusin.
 */
export class FocusReturn {
  private target: HTMLElement | SVGElement | null = null
  private timer = 0

  /** Focuses `element`, marked as Keyward's hand-back. */
  to(element: HTMLElement | SVGElement): void {
    clearTimeout(this.timer)
    this.target = element
    this.timer = window.setTimeout(() => {
      this.target = null
    }, HAND_BACK_MS)
    element.focus({ preventScroll: true })
  }

  /** Whether a focusin on `target` is the hand-back; true for one focusin only. */
  isReturning(target: EventTarget | null): boolean {
    if (!this.target || target !== this.target) return false
    this.forget()
    return true
  }

  /** Drops the mark of a hand-back still waiting for its focusin. */
  forget(): void {
    clearTimeout(this.timer)
    this.target = null
  }
}
