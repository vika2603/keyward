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

describe("changes beside the fields", () => {
  const settle = () => vi.advanceTimersByTimeAsync(SETTLE_MS)

  it("does not scan for a plain element added to a container that also holds a form", async () => {
    document.body.innerHTML = `${SIGN_IN}<input type="hidden" name="csrf">`
    const scans = trackFields()
    const toast = document.createElement("div")
    toast.innerHTML = "<p>Saved</p>"
    document.body.append(toast)
    await settle()
    toast.remove()
    await settle()
    expect(scans).toHaveLength(1)
  })

  it.each([
    ["a link", `<a href="/reset">Trouble signing in?</a>`],
    ["a button", `<button type="button">Create an account</button>`],
    ["plain words about a forgotten password", "<span>Forgot password?</span>"],
  ])(
    "scans for %s added outside the form, which may say what it is for",
    async (_kind, html) => {
      document.body.innerHTML = SIGN_IN
      const scans = trackFields()
      const help = document.createElement("div")
      help.innerHTML = html
      document.body.append(help)
      await settle()
      expect(scans).toHaveLength(2)
    },
  )

  it("scans when the heading changes beside fields that have no form or button", async () => {
    document.body.innerHTML = `
      <h2>Create account</h2>
      <div><input type="email" name="email"></div>
      <div><input type="password" name="password"></div>
      <a class="button">Go</a>`
    const scans = trackFields()
    const heading = document.querySelector("h2")
    if (!heading) throw new Error("No heading")
    heading.textContent = "Log in"
    await settle()
    expect(scans).toHaveLength(2)
    const other = document.createElement("h2")
    other.textContent = "Create account"
    heading.replaceWith(other)
    await settle()
    expect(scans).toHaveLength(3)
  })

  it("scans at the next change once the page has another address", async () => {
    document.body.innerHTML = SIGN_IN
    const scans = trackFields()
    const note = document.createElement("p")
    document.body.append(note)
    await settle()
    expect(scans).toHaveLength(1)
    history.pushState(null, "", "/sign-up")
    note.remove()
    await settle()
    expect(scans).toHaveLength(2)
  })

  it.each(["open", "closed"] as const)(
    "finds a form the page renders into the %s shadow root of a plain element it added",
    async (mode) => {
      document.body.innerHTML = `<input type="search" name="q">`
      const scans = trackFields()
      const host = document.createElement("div")
      document.body.append(host)
      await vi.advanceTimersByTimeAsync(20)
      host.attachShadow({ mode }).innerHTML = SIGN_IN
      await settle()
      expect(loginNames(scans)).toEqual(["password", "username"])
    },
  )

  it("finds a form shown by the removal of a plain element beside it", async () => {
    document.body.innerHTML = `<div class="cover"></div>${SIGN_IN}`
    const cover = document.querySelector(".cover")
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () =>
        cover?.isConnected
          ? new DOMRect(0, 0, 0, 0)
          : new DOMRect(10, 10, 200, 32),
    )
    const scans = trackFields()
    expect(loginNames(scans)).toEqual([])
    cover?.remove()
    await settle()
    expect(loginNames(scans)).toEqual(["password", "username"])
  })

  it("asks once per batch whether a changed container holds an input", async () => {
    document.body.innerHTML = `${SIGN_IN}<ul></ul>`
    trackFields()
    const list = document.querySelector("ul")
    if (!list) throw new Error("No list")
    const lookups = vi.spyOn(list, "querySelector")
    for (let index = 0; index < 50; index++) {
      const item = document.createElement("li")
      item.innerHTML = `<a href="#${index}">Item</a>`
      list.append(item)
    }
    await vi.advanceTimersByTimeAsync(0)
    expect(
      lookups.mock.calls.filter(([selector]) => selector === "input"),
    ).toHaveLength(1)
  })

  it("stops looking for shadow roots in time on a page with more custom elements than it polls", async () => {
    document.body.innerHTML = "<x-plain></x-plain>".repeat(300)
    const scans = trackFields()
    await vi.advanceTimersByTimeAsync(80_000)
    const settled = scans.length
    expect(settled).toBeGreaterThan(1)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(scans).toHaveLength(settled)
  })

  it("stops looking for them once the page removes them", async () => {
    document.body.innerHTML = `<main>${"<x-plain></x-plain>".repeat(250)}</main>`
    const scans = trackFields()
    await vi.advanceTimersByTimeAsync(2000)
    document.querySelector("main")?.remove()
    await vi.advanceTimersByTimeAsync(9000)
    const settled = scans.length
    await vi.advanceTimersByTimeAsync(40_000)
    expect(scans).toHaveLength(settled)
  })

  it("waits anew for the shadow root of an element the page puts back after a while", async () => {
    const host = document.createElement("login-panel")
    document.body.append(host)
    const scans = trackFields()
    await vi.advanceTimersByTimeAsync(2000)
    host.remove()
    await vi.advanceTimersByTimeAsync(90_000)
    document.body.append(host)
    await vi.advanceTimersByTimeAsync(1000)
    host.attachShadow({ mode: "closed" }).innerHTML = SIGN_IN
    await vi.advanceTimersByTimeAsync(9000)
    expect(loginNames(scans)).toEqual(["password", "username"])
  })

  it("counts the page once per scan for a form that wraps it, however many inputs it has", () => {
    const countWalks = (inputs: number) => {
      document.body.innerHTML = `<form><header></header>${"<p></p>".repeat(120)}${'<input name="q">'.repeat(inputs)}<input type="password" name="password"></form>`
      const form = document.querySelector("form")
      if (!form) throw new Error("No form")
      const walks = vi.spyOn(form, "getElementsByTagName")
      trackFields()
      return walks.mock.calls.length
    }
    expect(countWalks(5)).toBe(1)
    expect(countWalks(12)).toBe(1)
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
