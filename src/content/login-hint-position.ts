import type { HintPosition } from "@/lib/login-method"

function intersects(a: DOMRect, b: DOMRect) {
  return (
    b.width > 0 &&
    b.height > 0 &&
    a.left < b.right &&
    a.right > b.left &&
    a.top < b.bottom &&
    a.bottom > b.top
  )
}

const recentLabel =
  /^(?:last used|recently used|last selected|上次使用|最近使用|上次选择|上次使用的登录方式)$/i

// Pseudo-elements have no separate hit target. Only consider the control
// itself and wrappers that closely follow its bounds.
function hasGeneratedLabel(element: Element) {
  return ["::before", "::after"].some((pseudo) => {
    const style = getComputedStyle(element, pseudo)
    return (
      style.display !== "none" &&
      style.visibility === "visible" &&
      style.opacity !== "0" &&
      recentLabel.test(style.content.replace(/^["']|["']$/g, "").trim())
    )
  })
}

// Hit testing alone misses text inside the button and decorative, non-clickable icons.
function occupied(target: Element, area: DOMRect, button: DOMRect) {
  let duplicate = false
  const boxes: DOMRect[] = []
  const range = document.createRange()
  function text(node: Node) {
    if (!node.textContent?.trim()) return
    range.selectNodeContents(node)
    const rects = range.getClientRects()
    boxes.push(...rects)
    if (
      recentLabel.test(node.textContent.trim().replace(/\s+/g, " ")) &&
      Array.from(rects).some((r) => intersects(button, r))
    )
      duplicate = true
  }
  const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) text(node)
  for (const child of target.querySelectorAll("*")) {
    if (child.childElementCount && !child.matches("svg")) continue
    if (child.textContent?.trim() && !child.matches("svg")) continue
    boxes.push(...child.getClientRects())
  }
  // Badges may be mounted beside a wrapper or in a display:contents portal.
  // Limit work on large pages, and never inspect Keyward's own floating element.
  let budget = 120
  function nearby(node: Node, depth: number) {
    if (--budget < 0 || duplicate) return
    if (node.nodeType === Node.TEXT_NODE) {
      text(node)
      return
    }
    if (!(node instanceof Element) || node.localName === "keyward-login-hint")
      return
    const rect = node.getBoundingClientRect()
    const overlaps = intersects(area, rect)
    if (overlaps && rect.width <= area.width && rect.height <= area.height) {
      if (
        !node.checkVisibility({
          visibilityProperty: true,
          opacityProperty: true,
        })
      )
        return
      if (
        intersects(button, rect) &&
        recentLabel.test(node.textContent?.trim().replace(/\s+/g, " ") ?? "")
      ) {
        duplicate = true
        return
      }
      boxes.push(rect)
    }
    if (depth === 0 || (!overlaps && rect.width && rect.height)) return
    for (const child of node.childNodes) {
      if (budget <= 0 || duplicate) break
      nearby(child, depth - 1)
    }
  }
  let branch = target
  while (
    branch.parentElement &&
    branch !== document.body &&
    budget > 0 &&
    !duplicate
  ) {
    const bounds = branch.getBoundingClientRect()
    if (
      bounds.height <= area.height &&
      bounds.width <= area.width + 40 &&
      hasGeneratedLabel(branch)
    )
      return null
    for (const sibling of branch.parentElement.childNodes) {
      if (sibling !== branch) nearby(sibling, 4)
      if (budget <= 0 || duplicate) break
    }
    branch = branch.parentElement
  }
  return duplicate ? null : boxes
}

export function hintPlacement(
  target: Element,
  host: HTMLElement,
  preferred: HintPosition,
) {
  const rect = target.getBoundingClientRect()
  const width = host.offsetWidth,
    height = host.offsetHeight
  if (
    !width ||
    !height ||
    rect.width < Math.max(96, width + 12) ||
    rect.height < 28 ||
    rect.bottom <= 0 ||
    rect.top >= innerHeight
  )
    return null
  const boxes = occupied(
    target,
    new DOMRect(
      rect.left,
      rect.top - height,
      rect.width,
      rect.height + height * 2,
    ),
    rect,
  )
  if (!boxes) return null
  const left = preferred.endsWith("left"),
    bottom = preferred.startsWith("bottom")
  // Try the same edge first, then the opposite edge. Leave the user's setting untouched.
  for (const lower of [bottom, !bottom]) {
    for (const start of [left, !left]) {
      const x = start ? rect.left + 6 : rect.right - 6 - width
      const y = (lower ? rect.bottom : rect.top) - Math.floor(height / 2)
      const box = new DOMRect(x, y, width, height)
      if (
        x < 0 ||
        y < 0 ||
        box.right > innerWidth ||
        box.bottom > innerHeight ||
        boxes.some((r) => intersects(box, r))
      )
        continue
      if (clearAt(box, target, rect)) return { x, y }
    }
  }
  return null
}

function clearAt(box: DOMRect, target: Element, rect: DOMRect) {
  // Sample both halves of the badge for floating controls, clipped containers and overlays.
  for (const y of [box.top + 1, box.top + box.height / 2, box.bottom - 1]) {
    const inside = y >= rect.top && y < rect.bottom
    const steps = Math.ceil((box.width - 2) / 8)
    for (let i = 0; i <= steps; i++) {
      const hit = document.elementFromPoint(
        box.left + 1 + ((box.width - 2) * i) / steps,
        y,
      )
      if (!hit || !(target.contains(hit) || (!inside && hit.contains(target))))
        return false
    }
  }
  return true
}
