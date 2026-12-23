// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { deepActiveElement, focusTarget } from "./deep-dom"
import { stubLayout } from "./test-support"

beforeEach(() => {
  fakeBrowser.reset()
  stubLayout()
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ""
})

it("finds the focused field in a closed root attached after its host was found to have none", () => {
  document.body.innerHTML = `<div tabindex="0"></div>`
  const host = document.body.firstElementChild
  if (!(host instanceof HTMLElement)) throw new Error("No host")
  host.focus()
  expect(deepActiveElement()).toBe(host)

  const root = host.attachShadow({ mode: "closed" })
  root.innerHTML = "<input>"
  root.querySelector("input")?.focus()
  let target: EventTarget | null = null
  document.addEventListener(
    "focusin",
    (event) => {
      target = focusTarget(event)
    },
    { once: true },
  )
  // Outside a closed root, the browser reports the focus as the host's.
  host.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
  expect(target).toBe(root.querySelector("input"))
})
