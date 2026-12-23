/** Whether page controls can be seen and filled in their current layout. */

import { composedParent } from "./deep-dom"
import { isDecoyField } from "./field-hints"

/** Elements smaller than this, in CSS pixels, either way are taken as hidden. */
export const MIN_VISIBLE_SIZE = 8
/** Elements at or below this opacity are taken as hidden. */
const MAX_HIDDEN_OPACITY = 0.05

/** Zero-area clip-path shapes pages or clickjackers use to hide inputs while keeping layout size. */
const ZERO_CLIP_PATH =
  /^inset\(\s*(?:50%|100%)(?:\s|\)|$)|^circle\(\s*0(?:px|%|em|rem)?(?:\s|\)|$)|^ellipse\(\s*0(?:px|%|em|rem)?(?:\s|\)|$)|^polygon\(\s*0(?:px|%)?\s+0(?:px|%)?(?:\s*,\s*0(?:px|%)?\s+0(?:px|%)?)*\s*\)/i
const ZERO_LEGACY_CLIP =
  /^rect\(\s*0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?\s*\)$/i

function isClippedOut(
  element: HTMLElement,
  style: CSSStyleDeclaration,
): boolean {
  const clipPath =
    style.clipPath ||
    style.getPropertyValue("clip-path") ||
    element.style.clipPath
  if (clipPath && clipPath !== "none" && ZERO_CLIP_PATH.test(clipPath.trim()))
    return true
  const clip =
    style.clip || style.getPropertyValue("clip") || element.style.clip
  return Boolean(clip && clip !== "auto" && ZERO_LEGACY_CLIP.test(clip.trim()))
}

function hasHiddenOpacity(style: CSSStyleDeclaration): boolean {
  if (style.opacity === "") return false
  const value = Number(style.opacity)
  return !(value > MAX_HIDDEN_OPACITY)
}

/** Whether a box with `style` leaves the flow, which can take it out of an ancestor's overflow clip. */
function isOutOfFlow(style: CSSStyleDeclaration): boolean {
  return style.position === "absolute" || style.position === "fixed"
}

function clipsOverflow(overflow: string): boolean {
  return overflow === "hidden" || overflow === "clip"
}

/**
 * Whether `ancestor` clips its content to a box too thin to show any of it, as a sign-in step
 * shut to no height does with the password field it reveals later. The box's own size decides, not
 * where the content lies in it, so a field scrolled out of a container still counts as shown.
 */
function clipsContentAway(
  ancestor: HTMLElement,
  style: CSSStyleDeclaration,
): boolean {
  const clipsX = clipsOverflow(style.overflowX)
  const clipsY = clipsOverflow(style.overflowY)
  if (!clipsX && !clipsY) return false
  const box = ancestor.getBoundingClientRect()
  return (
    (clipsX && box.width < MIN_VISIBLE_SIZE) ||
    (clipsY && box.height < MIN_VISIBLE_SIZE)
  )
}

/** Whether an ancestor's `style` hides everything in it; `clipReaches` says if its overflow clip applies. */
function hidesContent(
  ancestor: HTMLElement,
  style: CSSStyleDeclaration,
  clipReaches: boolean,
): boolean {
  return (
    style.display === "none" ||
    hasHiddenOpacity(style) ||
    isClippedOut(ancestor, style) ||
    (clipReaches && clipsContentAway(ancestor, style))
  )
}

export function isVisible(element: HTMLElement): boolean {
  if (!element.isConnected) return false
  const rect = element.getBoundingClientRect()
  if (rect.width < MIN_VISIBLE_SIZE || rect.height < MIN_VISIBLE_SIZE)
    return false
  const style = getComputedStyle(element)
  if (
    style.visibility === "hidden" ||
    style.visibility === "collapse" ||
    style.display === "none" ||
    hasHiddenOpacity(style) ||
    isClippedOut(element, style)
  )
    return false
  // Past an out-of-flow box, an ancestor's clip may not reach the element, so it is not judged.
  let clipReaches = !isOutOfFlow(style)
  for (
    let ancestor = composedParent(element);
    ancestor && ancestor !== element.ownerDocument.documentElement;
    ancestor = composedParent(ancestor)
  ) {
    if (!(ancestor instanceof HTMLElement)) continue
    const ancestorStyle = getComputedStyle(ancestor)
    // The body's overflow usually goes to the viewport, as when a page locks scrolling.
    const clipApplies = clipReaches && ancestor !== element.ownerDocument.body
    if (hidesContent(ancestor, ancestorStyle, clipApplies)) return false
    if (isOutOfFlow(ancestorStyle)) clipReaches = false
  }
  return true
}

/**
 * Whether another page element covers the center of `element` in the viewport (e.g. a modal
 * backdrop or clickjacking overlay). Returns false when off-screen or when the runtime has no
 * layout hit-testing.
 */
export function isOccluded(
  element: HTMLElement,
  isOwnNode?: (node: Node) => boolean,
): boolean {
  const rect = element.getBoundingClientRect()
  if (rect.width < MIN_VISIBLE_SIZE || rect.height < MIN_VISIBLE_SIZE)
    return true
  const centerX = rect.left + rect.width / 2
  const centerY = rect.top + rect.height / 2
  if (
    centerX < 0 ||
    centerY < 0 ||
    centerX > window.innerWidth ||
    centerY > window.innerHeight
  )
    return false
  const root = element.getRootNode() as Partial<DocumentOrShadowRoot>
  if (typeof root.elementFromPoint !== "function") return false
  const hit = root.elementFromPoint(centerX, centerY)
  if (!hit) return false
  if (hit === element || element.contains(hit)) return false
  if (isOwnNode?.(hit)) return false
  if (
    element instanceof HTMLInputElement &&
    [...(element.labels ?? [])].some(
      (label) => label === hit || label.contains(hit),
    )
  )
    return false
  return true
}

/** Where an element is and how large, to the pixel, to tell whether it moved. */
export function rectKeyOf(element: Element): string {
  const { left, top, right, bottom } = element.getBoundingClientRect()
  return [left, top, right, bottom].map(Math.round).join(",")
}

/** Whether the user could type into the field now. Hidden inputs are left out before any layout read. */
export function isFillable(
  input: HTMLInputElement,
  visible = isVisible,
): boolean {
  return (
    input.type !== "hidden" &&
    !input.disabled &&
    !input.matches(":disabled") &&
    !input.readOnly &&
    !isDecoyField(input) &&
    visible(input)
  )
}
