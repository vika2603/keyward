// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { ContentScriptContext } from "wxt/utils/content-script-context"
import type { FoundFields } from "./field-finder"
import { fieldKey, loadFieldRoles } from "./field-roles"
import { FieldTracker } from "./field-tracker"
import { countDocumentWalks, stubLayout } from "./test-support"

const SIGN_IN = `
  <form>
    <input name="username">
    <input type="password" name="password">
    <button>Sign in</button>
  </form>`

/** A first step that asks for the username alone, which nothing but its name marks as one. */
const USERNAME_STEP = `
  <form>
    <label for="login-name">Username</label>
    <input id="login-name" name="username">
    <button>Next</button>
  </form>`

/** Longer than the wait after a page change. */
const SETTLE_MS = 500

let ctx: ContentScriptContext

beforeEach(() => {
  fakeBrowser.reset()
  vi.useFakeTimers()
  stubLayout()
  ctx = new ContentScriptContext("field-tracker-test")
})

afterEach(() => {
  ctx.abort()
  loadFieldRoles(document)
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.head.innerHTML = ""
  document.body.innerHTML = ""
})

/** Tracks the page's fields and returns the fields of every scan, the first one's included. */
function trackFields(): FoundFields[] {
  const scans: FoundFields[] = []
  new FieldTracker(ctx, {
    isKeywardNode: () => false,
    askCodes: async () => false,
    onScan: (fields) => scans.push(fields),
  }).start()
  return scans
}

/** The names of the login fields the last scan found, in alphabetical order. */
function loginNames(scans: readonly FoundFields[]): string[] {
  return (scans.at(-1)?.login.map((field) => field.name) ?? []).sort()
}

describe("tracking the fields while the page changes", () => {
  it("shares one document walk with saved field rules and rechecks layout on a later scan", async () => {
    document.body.innerHTML = SIGN_IN
    const input = document.querySelector("input")
    if (!input) throw new Error("Missing username")
    loadFieldRoles(document, [{ key: fieldKey(input) ?? "", role: "username" }])
    const walks = countDocumentWalks()
    const box = vi.fn(() => new DOMRect(10, 10, 200, 32))
    input.getBoundingClientRect = box
    const scans = trackFields()
    expect(walks()).toBe(1)
    expect(box).toHaveBeenCalledOnce()
    expect(loginNames(scans)).toContain("username")
    box.mockReturnValue(new DOMRect())
    input.className = "hidden"
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(loginNames(scans)).not.toContain("username")
    expect(walks()).toBe(2)
  })

  it("polls an unhydrated host without walking the page until its closed root arrives", async () => {
    const host = document.createElement("login-panel")
    document.body.append(host)
    const walks = countDocumentWalks()
    const scans = trackFields()
    await vi.advanceTimersByTimeAsync(1600)
    expect(walks()).toBe(1)
    host.attachShadow({ mode: "closed" }).innerHTML = SIGN_IN
    await vi.advanceTimersByTimeAsync(2100)
    expect(loginNames(scans)).toEqual(["password", "username"])
    expect(walks()).toBe(2)
    await vi.advanceTimersByTimeAsync(9000)
    expect(walks()).toBe(2)
  })

  it("finds a username step once the class of the modal around it shows it", async () => {
    document.body.innerHTML = `
      <style>.modal:not(.open) { display: none }</style>
      <div class="modal"><div class="body">${USERNAME_STEP}</div></div>`
    const scans = trackFields()
    expect(loginNames(scans)).toEqual([])

    document.querySelector(".modal")?.classList.add("open")
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(loginNames(scans)).toEqual(["username"])
  })

  it("does not scan again while the page restyles its root and body around a shown form", async () => {
    document.body.innerHTML = SIGN_IN
    const scans = trackFields()
    expect(loginNames(scans)).toEqual(["password", "username"])

    for (let frame = 0; frame < 20; frame++) {
      document.documentElement.style.setProperty("--scroll", String(frame))
      document.body.classList.toggle("scrolled")
      await vi.advanceTimersByTimeAsync(50)
    }
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(scans).toHaveLength(1)
  })

  it("finds a login form once the class of a dropdown scaled to nothing shows it", async () => {
    // A transform leaves the layout box in place and shrinks only the drawn one.
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(32)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        return this.closest(".dropdown:not(.open)")
          ? new DOMRect(10, 10, 0, 0)
          : new DOMRect(10, 10, 200, 32)
      },
    )
    document.body.innerHTML = `<div class="dropdown">${SIGN_IN}</div>`
    const scans = trackFields()
    expect(loginNames(scans)).toEqual([])

    document.querySelector(".dropdown")?.classList.add("open")
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(loginNames(scans)).toEqual(["password", "username"])
  })

  it("finds a username step shown after more hidden checkboxes than it watches inputs", async () => {
    const checkboxes = Array.from(
      { length: 40 },
      (_, index) =>
        `<label class="check"><input type="checkbox" name="facet-${index}">Facet ${index}</label>`,
    ).join("")
    document.body.innerHTML = `
      <style>.check input { opacity: 0 } .modal:not(.open) { display: none }</style>
      <div>${checkboxes}</div>
      <div class="modal">${USERNAME_STEP}</div>`
    const scans = trackFields()
    expect(loginNames(scans)).toEqual([])

    document.querySelector(".modal")?.classList.add("open")
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(loginNames(scans)).toEqual(["username"])
  })

  it("drops the fields once the class of a wrapper hides them", async () => {
    document.body.innerHTML = `
      <style>.closed { display: none }</style>
      <div class="dialog">${SIGN_IN}</div>`
    const scans = trackFields()
    expect(loginNames(scans)).toEqual(["password", "username"])

    document.querySelector(".dialog")?.classList.add("closed")
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(loginNames(scans)).toEqual([])
  })
})

describe("asking whether code fields count", () => {
  const CODE_STEP = `
    <form>
      <label for="code">Verification code</label>
      <input id="code" name="code" autocomplete="one-time-code">
      <button>Verify</button>
    </form>`

  /** Tracks the page's fields while the background answers questions about codes with `askCodes`. */
  function trackCodeFields(askCodes: () => Promise<boolean | null>) {
    const scans: FoundFields[] = []
    const tracker = new FieldTracker(ctx, {
      isKeywardNode: () => false,
      askCodes,
      onScan: (fields) => scans.push(fields),
    })
    tracker.start()
    return { tracker, scans }
  }

  const codeNames = (scans: readonly FoundFields[]) =>
    scans.at(-1)?.code.map((field) => field.name)

  it("scans again only when the answer changes which code fields count", async () => {
    document.body.innerHTML = CODE_STEP
    let available = true
    const askCodes = vi.fn(async () => available)
    const { tracker, scans } = trackCodeFields(askCodes)
    await vi.advanceTimersByTimeAsync(0)
    expect(codeNames(scans)).toEqual(["code"])
    const scansWithCodes = scans.length

    tracker.recheckCodes()
    await vi.advanceTimersByTimeAsync(0)
    expect(askCodes).toHaveBeenCalledTimes(2)
    expect(scans).toHaveLength(scansWithCodes)

    available = false
    tracker.recheckCodes()
    await vi.advanceTimersByTimeAsync(0)
    expect(codeNames(scans)).toEqual([])
  })

  it("does not ask again for a page without code fields", async () => {
    document.body.innerHTML = SIGN_IN
    const askCodes = vi.fn(async () => true)
    const { tracker } = trackCodeFields(askCodes)

    tracker.recheckCodes()
    await vi.advanceTimersByTimeAsync(0)
    expect(askCodes).not.toHaveBeenCalled()
  })

  it("follows the latest answer when an earlier question answers late", async () => {
    document.body.innerHTML = CODE_STEP
    let answerFirst: (available: boolean) => void = () => {}
    const askCodes = vi
      .fn<() => Promise<boolean | null>>()
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answerFirst = resolve
        }),
      )
      .mockResolvedValue(true)
    const { tracker, scans } = trackCodeFields(askCodes)

    tracker.recheckCodes()
    await vi.advanceTimersByTimeAsync(0)
    expect(codeNames(scans)).toEqual(["code"])
    answerFirst(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(codeNames(scans)).toEqual(["code"])
  })

  it("asks again after the configuration changed while a question was waiting", async () => {
    document.body.innerHTML = CODE_STEP
    const askCodes = vi
      .fn<() => Promise<boolean | null>>()
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValue(true)
    const { tracker, scans } = trackCodeFields(askCodes)

    tracker.forgetCodes()
    tracker.scan()
    await vi.advanceTimersByTimeAsync(0)
    expect(codeNames(scans)).toEqual(["code"])
  })
})
