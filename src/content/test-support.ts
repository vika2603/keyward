import { vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"

/**
 * happy-dom lays nothing out and computes no default opacity, so every element would count as
 * hidden. This gives each element a box the size of a text field and full opacity, with nothing
 * drawn over it. It also hands closed shadow roots to the extension, as the browser does.
 */
export function stubLayout(): void {
  const closedRoots = new WeakMap<Element, ShadowRoot>()
  const attachShadow = Element.prototype.attachShadow
  vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (
    this: Element,
    init: ShadowRootInit,
  ) {
    const root = attachShadow.call(this, init)
    if (init.mode === "closed") closedRoots.set(this, root)
    return root
  })
  vi.spyOn(fakeBrowser.dom, "openOrClosedShadowRoot").mockImplementation(
    (element) => element.shadowRoot ?? closedRoots.get(element) ?? null,
  )
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(10, 10, 200, 32),
  )
  const computedStyle = globalThis.getComputedStyle
  vi.spyOn(globalThis, "getComputedStyle").mockImplementation(
    (element, pseudoElement) =>
      new Proxy(computedStyle(element, pseudoElement), {
        get: (style, key) =>
          key === "opacity" ? style.opacity || "1" : Reflect.get(style, key),
      }),
  )
  // The global Document and ShadowRoot are not the classes of happy-dom's nodes.
  const shadowRoot = document
    .createElement("div")
    .attachShadow({ mode: "open" })
  for (const root of [document, Object.getPrototypeOf(shadowRoot)])
    Object.defineProperty(root, "elementsFromPoint", {
      value: () => [],
      configurable: true,
    })
}

/** Marks an event as coming from the user; happy-dom leaves `isTrusted` unset. */
export function trusted<T extends Event>(event: T): T {
  Object.defineProperty(event, "isTrusted", { value: true })
  return event
}

/** Counts the walks over the whole document that finding fields makes. */
export function countDocumentWalks(): () => number {
  const walks = vi.spyOn(document, "createTreeWalker")
  return () => walks.mock.calls.filter(([root]) => root === document).length
}
