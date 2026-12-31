import type { Locator, Page } from "playwright-core"
import { expect } from "vitest"

/**
 * Resolves in a document once it has drawn its latest changes, its fonts have loaded and its
 * animations that end, such as a view's fade-in, have ended. Endless ones, as a spinner's, are
 * left running. Passed to `evaluate`, so it uses nothing from this file.
 */
export async function animationsEnded(): Promise<void> {
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  )
  await document.fonts.ready
  const ending = document
    .getAnimations()
    .filter(
      (animation) =>
        animation.effect?.getComputedTiming().endTime !==
        Number.POSITIVE_INFINITY,
    )
  await Promise.all(
    ending.map((animation) => animation.finished.catch(() => undefined)),
  )
}

/** Check layout on every run and retain screenshots only when requested. */
export function layoutCapture(section: string) {
  return async (page: Page, name: string) => {
    await page.evaluate(animationsEnded)
    await saveShot(page, `${section}-${name}`, {
      fullPage: true,
      animations: "allow",
    })
    expect(await page.evaluate(documentLayoutFaults), name).toEqual([])
  }
}

/**
 * The layout faults a reader would see in the document the function runs in:
 * - the page, or a list meant to scroll only up and down, scrolls sideways;
 * - text spills out of its box, or is cut off without an ellipsis;
 * - text or a visible box (a card, a chip, a button) is cut off by a box that hides what
 *   overflows it, such as a dialog, or sticks out of the visible box around it;
 * - text lies past the window's edge;
 * - an unfilled placeholder, "undefined", "NaN" or "[object Object]" shows.
 *
 * Positions are compared as laid out, from the text itself and from elements' boxes, rather than
 * from `scrollWidth`, which counts invisible pseudo-elements such as the larger hit areas of
 * checkboxes and switches. Only a box with an `overflow-x-auto` or `overflow-x-scroll` class may
 * scroll sideways.
 *
 * Pass the function to `page.evaluate` or `frame.evaluate`: it runs in the page, so it must use
 * nothing from outside its own body.
 */
export function documentLayoutFaults(): string[] {
  const faults: string[] = []
  const tolerance = 1
  interface Span {
    left: number
    right: number
  }

  const describeElement = (element: Element) => {
    const label = element.getAttribute("aria-label") ?? ""
    const text = (element.textContent ?? "").trim().replace(/\s+/g, " ")
    const shown = text.length > 50 ? `${text.slice(0, 50)}…` : text
    const labelPart = label ? ` aria-label="${label}"` : ""
    return `<${element.tagName.toLowerCase()}${labelPart}> "${shown}"`
  }
  const meantToScrollSideways = (element: Element) =>
    /\boverflow-x-(auto|scroll)\b/.test(element.getAttribute("class") ?? "")
  const scrolls = (style: CSSStyleDeclaration) =>
    style.overflowX === "auto" || style.overflowX === "scroll"
  const isRendered = (element: HTMLElement, style: CSSStyleDeclaration) =>
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    Number.parseFloat(style.opacity) > 0 &&
    element.getClientRects().length > 0
  const hasVisibleBox = (style: CSSStyleDeclaration) => {
    const transparent = (color: string) =>
      color === "transparent" || /^rgba\(.*,\s*0\)$/.test(color)
    const hasBorder = [
      style.borderLeftWidth,
      style.borderRightWidth,
      style.borderTopWidth,
      style.borderBottomWidth,
    ].some((width) => Number.parseFloat(width) > 0)
    return (
      !transparent(style.backgroundColor) ||
      hasBorder ||
      style.boxShadow !== "none"
    )
  }
  /** Where the element's own text lies, from the line boxes of its text nodes. */
  const textSpan = (element: HTMLElement): Span | null => {
    let left = Number.POSITIVE_INFINITY
    let right = Number.NEGATIVE_INFINITY
    for (const node of element.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !(node.textContent ?? "").trim())
        continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const line of range.getClientRects()) {
        if (line.width === 0) continue
        left = Math.min(left, line.left)
        right = Math.max(right, line.right)
      }
    }
    return left <= right ? { left, right } : null
  }
  /** The span inside the element's border, where its content shows. */
  const paddingSpan = (element: HTMLElement, style: CSSStyleDeclaration) => {
    const rect = element.getBoundingClientRect()
    return {
      left: rect.left + Number.parseFloat(style.borderLeftWidth),
      right: rect.right - Number.parseFloat(style.borderRightWidth),
    }
  }
  const outside = (inner: Span, outer: Span) =>
    inner.right > outer.right + tolerance || inner.left < outer.left - tolerance
  /** The nearest ancestor that hides or scrolls what overflows it sideways; null for the window. */
  const clippingAncestor = (element: HTMLElement): HTMLElement | null => {
    for (
      let ancestor = element.parentElement;
      ancestor && ancestor !== document.body;
      ancestor = ancestor.parentElement
    )
      if (getComputedStyle(ancestor).overflowX !== "visible") return ancestor
    return null
  }
  /** The nearest ancestor a reader sees as a box, by its background, border or shadow. */
  const visibleBoxAncestor = (element: HTMLElement): HTMLElement | null => {
    for (
      let ancestor = element.parentElement;
      ancestor && ancestor !== document.body;
      ancestor = ancestor.parentElement
    )
      if (hasVisibleBox(getComputedStyle(ancestor))) return ancestor
    return null
  }

  const root = document.documentElement
  if (root.scrollWidth > window.innerWidth + tolerance)
    faults.push(
      `the page scrolls sideways: ${root.scrollWidth}px wide in a ${window.innerWidth}px window`,
    )

  for (const element of document.body.querySelectorAll<HTMLElement>("*")) {
    const style = getComputedStyle(element)
    if (!isRendered(element, style)) continue
    const rect = element.getBoundingClientRect()
    // Labels for screen readers alone are clipped to a pixel on purpose.
    const isScreenReaderOnly = rect.width <= 1 && rect.height <= 1
    if (isScreenReaderOnly) continue

    const scrollsSideways =
      scrolls(style) && element.scrollWidth > element.clientWidth + tolerance
    if (scrollsSideways && !meantToScrollSideways(element))
      faults.push(`a list scrolls sideways: ${describeElement(element)}`)

    const text = textSpan(element)
    const box = hasVisibleBox(style) ? rect : null
    if (!text && !box) continue
    const description = describeElement(element)

    if (text && !scrolls(style) && outside(text, paddingSpan(element, style))) {
      if (style.overflowX === "visible")
        faults.push(`text spills out of its box: ${description}`)
      else if (style.textOverflow !== "ellipsis")
        faults.push(`text is cut off without an ellipsis: ${description}`)
    }

    // Text the element clips itself, as a truncated name does, shows only within its box.
    const ownClip =
      style.overflowX === "visible" ? null : paddingSpan(element, style)
    const shownText =
      text && ownClip
        ? {
            left: Math.max(text.left, ownClip.left),
            right: Math.min(text.right, ownClip.right),
          }
        : text
    const shown = [shownText, box].filter((span): span is Span => span !== null)
    const ink = {
      left: Math.min(...shown.map((span) => span.left)),
      right: Math.max(...shown.map((span) => span.right)),
    }
    const clipper = clippingAncestor(element)
    // The text in a label for screen readers alone is clipped with the label.
    const clipperRect = clipper?.getBoundingClientRect()
    if (clipperRect && clipperRect.width <= 1 && clipperRect.height <= 1)
      continue
    if (!clipper) {
      if (outside(ink, { left: 0, right: window.innerWidth }))
        faults.push(`past the window's edge: ${description}`)
    } else {
      const clipperStyle = getComputedStyle(clipper)
      // What a scrolling box keeps out of view is the box's own fault, found above.
      const cutOff =
        !scrolls(clipperStyle) &&
        outside(ink, paddingSpan(clipper, clipperStyle))
      if (cutOff)
        faults.push(`cut off by ${describeElement(clipper)}: ${description}`)
    }
    const around = visibleBoxAncestor(element)
    const aroundIsClipper = around !== null && around === clipper
    if (
      around &&
      !aroundIsClipper &&
      outside(ink, around.getBoundingClientRect())
    )
      faults.push(`sticks out of ${describeElement(around)}: ${description}`)
  }

  const strayText = /\{\w+\}|\bundefined\b|\bNaN\b|\[object Object\]/g
  // biome-ignore lint/performance/useDomNodeTextContent: only the text a reader sees counts, not that of styles or hidden elements.
  let shownText = document.body.innerText
  // A generated value, shown by the generator and in its history entries, is random data rather than
  // text a view put together: the passphrase word list itself has the word "undefined".
  const generatedValues = document.body.querySelectorAll<HTMLElement>(
    '[data-testid="generated-value"], [data-entry]',
  )
  for (const element of generatedValues) {
    // biome-ignore lint/performance/useDomNodeTextContent: the value is taken out as the reader sees it, like the text above.
    shownText = shownText.replace(element.innerText, " ")
  }
  for (const match of shownText.matchAll(strayText))
    faults.push(`stray text "${match[0]}"`)
  return faults
}

/** Leave live animations enabled only for shots that need them. */
export async function saveShot(
  target: Page | Locator,
  name: string,
  options?: Pick<
    NonNullable<Parameters<Page["screenshot"]>[0]>,
    "animations" | "clip" | "fullPage"
  >,
) {
  const dir = process.env.KEYWARD_UI_SHOTS_DIR
  if (dir)
    await target.screenshot({
      path: `${dir}/${name}.png`,
      animations: "disabled",
      ...options,
    })
}
