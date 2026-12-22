// @vitest-environment happy-dom
// @vitest-environment-options {"settings": {"enableIframePageLoading": true, "navigation": {"disableChildFrameNavigation": true}}}
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { ContentScriptContext } from "wxt/utils/content-script-context"
import { CONTENT_MESSAGE, type ContentMessage } from "@/background/api"
import { fieldKey } from "./field-roles"
import { credentialsAround } from "./submitted-login"
import {
  countDocumentWalks,
  startContentScript,
  stubLayout,
  trusted,
} from "./test-support"

const SIGN_IN = `
  <form>
    <input name="username">
    <input type="password" name="password">
    <button>Sign in</button>
  </form>`

/** Longer than the wait after a page change and shorter than the regular rescan. */
const SETTLE_MS = 500

let ctx: ContentScriptContext | undefined

beforeEach(() => {
  fakeBrowser.reset()
  vi.useFakeTimers()
  stubLayout()
})

afterEach(() => {
  ctx?.abort()
  ctx = undefined
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.head.innerHTML = ""
  document.body.innerHTML = ""
})

function input(selector: string): HTMLInputElement {
  const found = document.querySelector<HTMLInputElement>(selector)
  if (!found) throw new Error(`No ${selector} in the page`)
  return found
}

function focusByUser(field: HTMLInputElement): void {
  field.dispatchEvent(
    trusted(new FocusEvent("focusin", { bubbles: true, composed: true })),
  )
}

describe("watching the page for fields", () => {
  it("does not scan again for the field icons it adds", async () => {
    document.body.innerHTML = SIGN_IN
    const walks = countDocumentWalks()
    ;({ ctx } = await startContentScript())
    const walksOfFirstScan = walks()
    expect(document.querySelector("keyward-field-icons")).not.toBeNull()

    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(walks()).toBe(walksOfFirstScan)
  })

  it("does not scan again while its menu opens, moves and grows", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const walks = countDocumentWalks()

    focusByUser(input("[name=username]"))
    await vi.advanceTimersByTimeAsync(0)
    expect(document.querySelector("iframe")).not.toBeNull()
    await page.send({ type: "menu.resize", height: 120 })
    window.dispatchEvent(new Event("scroll"))
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(walks()).toBe(0)

    document.querySelector("form")?.append(document.createElement("input"))
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(walks()).toBeGreaterThan(0)
  })

  it("does not scan again for changes away from the fields, as of a ticker", async () => {
    document.body.innerHTML = `
      <div class="card"><span>Item 1</span></div>
      <ul id="feed"></ul>
      ${SIGN_IN}`
    ;({ ctx } = await startContentScript())
    const walks = countDocumentWalks()

    const card = document.querySelector(".card")
    card?.classList.toggle("active")
    card?.setAttribute("style", "color: red")
    if (card?.firstElementChild) card.firstElementChild.textContent = "Item 2"
    const cardText = card?.firstElementChild?.firstChild
    if (cardText) cardText.nodeValue = "Item 3"
    const item = document.createElement("li")
    item.textContent = "tick"
    document.getElementById("feed")?.append(item)
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(walks()).toBe(0)
  })

  it("does not scan again for an icon the page swaps, even one with a title", async () => {
    document.body.innerHTML = `<div id="status"></div>${SIGN_IN}`
    ;({ ctx } = await startContentScript())
    const walks = countDocumentWalks()

    const icon = document.createElement("template")
    icon.innerHTML = `<svg viewBox="0 0 16 16"><title>Online</title><circle r="4"></circle></svg>`
    document.getElementById("status")?.replaceChildren(icon.content)
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(walks()).toBe(0)
  })

  it("takes a sign-in form for a sign-up once its button says so", async () => {
    document.body.innerHTML = `
      <form>
        <input type="email" name="email">
        <input type="password" name="password">
        <button>Sign in</button>
      </form>`
    const page = await startContentScript()
    ctx = page.ctx

    const button = document.querySelector("button")
    if (button) button.textContent = "Create account"
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    await openMenuOn(input("[name=password]"))
    expect(
      page.requests.find((request) => request.type === "content.openMenu")
        ?.payload,
    ).toMatchObject({ newPassword: true })
  })

  it("takes a sign-in form for a sign-up once a tab rewrites its button's text in place", async () => {
    document.body.innerHTML = `
      <div class="tabs"><span class="tab active">Sign in</span><span class="tab">Sign up</span></div>
      <form>
        <input type="email" name="email">
        <input type="password" name="password">
        <button>Sign in</button>
      </form>`
    const page = await startContentScript()
    ctx = page.ctx

    const [signIn, signUp] = document.querySelectorAll(".tab")
    signIn?.classList.remove("active")
    signUp?.classList.add("active")
    const label = document.querySelector("button")?.firstChild
    if (label) label.nodeValue = "Create account"
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    await openMenuOn(input("[name=password]"))
    expect(
      page.requests.find((request) => request.type === "content.openMenu")
        ?.payload,
    ).toMatchObject({ newPassword: true })
  })

  it("takes a sign-in form for a sign-up once the page's heading says so", async () => {
    document.body.innerHTML = `
      <h1>Sign in</h1>
      <form>
        <input type="email" name="email">
        <input type="password" name="password">
        <button>Continue</button>
      </form>`
    const page = await startContentScript()
    ctx = page.ctx

    const heading = document.querySelector("h1")
    if (heading) heading.textContent = "Create your account"
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    await openMenuOn(input("[name=password]"))
    expect(
      page.requests.find((request) => request.type === "content.openMenu")
        ?.payload,
    ).toMatchObject({ newPassword: true })
  })

  it("takes a sign-in form for a sign-up once the page replaces its heading", async () => {
    document.body.innerHTML = `
      <header><h1>Sign in</h1></header>
      <form>
        <input type="email" name="email">
        <input type="password" name="password">
        <button>Continue</button>
      </form>`
    const page = await startContentScript()
    ctx = page.ctx

    const heading = document.createElement("h1")
    heading.textContent = "Create your account"
    document.querySelector("header h1")?.replaceWith(heading)
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    await openMenuOn(input("[name=password]"))
    expect(
      page.requests.find((request) => request.type === "content.openMenu")
        ?.payload,
    ).toMatchObject({ newPassword: true })
  })

  it("takes a sign-in form for a sign-up once the page replaces its title", async () => {
    document.head.innerHTML = "<title>Sign in</title>"
    document.body.innerHTML = `
      <form>
        <input type="email" name="email">
        <input type="password" name="password">
        <button>Continue</button>
      </form>`
    const page = await startContentScript()
    ctx = page.ctx

    const title = document.createElement("title")
    title.textContent = "Create your account"
    document.querySelector("title")?.replaceWith(title)
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    await openMenuOn(input("[name=password]"))
    expect(
      page.requests.find((request) => request.type === "content.openMenu")
        ?.payload,
    ).toMatchObject({ newPassword: true })
  })

  it("finds a sign-in form the page inserts later", async () => {
    ;({ ctx } = await startContentScript())
    const container = document.createElement("div")
    container.innerHTML = SIGN_IN
    document.body.append(container)
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    await openMenuOn(input("[name=username]"))
  })

  it("finds a sign-in form once the class of its wrapper reveals it", async () => {
    document.body.innerHTML = `
      <style>.modal:not(.open) { display: none }</style>
      <div class="modal"><div class="body">${SIGN_IN}</div></div>`
    const page = await startContentScript()
    ctx = page.ctx
    expect(await page.send({ type: "fieldInfo" })).toMatchObject({
      hasField: false,
    })

    document.querySelector(".modal")?.classList.add("open")
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    await openMenuOn(input("[name=username]"))
  })

  it("finds fields in a shadow root once the class of a wrapper around its host reveals them", async () => {
    document.body.innerHTML = `
      <style>.modal:not(.open) { display: none }</style>
      <div class="modal"><div id="host"></div></div>`
    const root = document.getElementById("host")?.attachShadow({ mode: "open" })
    if (!root) throw new Error("No shadow host")
    root.innerHTML = SIGN_IN
    ;({ ctx } = await startContentScript())

    document.querySelector(".modal")?.classList.add("open")
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    const username = root.querySelector<HTMLInputElement>("[name=username]")
    if (!username) throw new Error("No username field")
    await openMenuOn(username)
  })

  it("drops the fields the page removes", async () => {
    document.body.innerHTML = `<div class="dialog">${SIGN_IN}</div>`
    const page = await startContentScript()
    ctx = page.ctx
    expect(await page.send({ type: "fieldInfo" })).toMatchObject({
      hasField: true,
    })

    document.querySelector(".dialog")?.remove()
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(await page.send({ type: "fieldInfo" })).toMatchObject({
      hasField: false,
    })
  })

  it.each([
    ["aria-hidden", '[aria-hidden="true"]', "false"],
    ["inert", "[inert]", null],
  ])(
    "finds a sign-in form once a change of its wrapper's %s reveals it",
    async (attribute, hiddenSelector, shownValue) => {
      document.body.innerHTML = `
      <style>${hiddenSelector} { display: none }</style>
      <div class="modal" ${attribute}="true">${SIGN_IN}</div>`
      const page = await startContentScript()
      ctx = page.ctx

      const modal = document.querySelector(".modal")
      if (shownValue === null) modal?.removeAttribute(attribute)
      else modal?.setAttribute(attribute, shownValue)
      await vi.advanceTimersByTimeAsync(SETTLE_MS)
      expect(await page.send({ type: "fieldInfo" })).toMatchObject({
        hasField: true,
      })
    },
  )

  it("finds a sign-in form once a change it does not watch lays out the form's fields", async () => {
    const layOut = fakeResizeObservers()
    document.body.innerHTML = `
      <style>.modal:not([data-open]) { display: none }</style>
      <div class="modal">${SIGN_IN}</div>`
    const page = await startContentScript()
    ctx = page.ctx

    document.querySelector(".modal")?.setAttribute("data-open", "")
    layOut()
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(await page.send({ type: "fieldInfo" })).toMatchObject({
      hasField: true,
    })
  })

  it("scans when the user focuses a field the page revealed through a change it does not watch", async () => {
    document.body.innerHTML = `
      <style>.modal:not([data-open]) { opacity: 0 }</style>
      <div class="modal">${SIGN_IN}</div>`
    const page = await startContentScript()
    ctx = page.ctx
    document.querySelector(".modal")?.setAttribute("data-open", "")
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(await page.send({ type: "fieldInfo" })).toMatchObject({
      hasField: false,
    })

    const username = input("[name=username]")
    username.focus()
    focusByUser(username)
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(menuIsOpen()).toBe(true)
  })
})

describe("following a change of the vaults", () => {
  const CODE_STEP = `
    <form>
      <label for="code">Verification code</label>
      <input id="code" name="code" autocomplete="one-time-code">
      <button>Verify</button>
    </form>`

  /** What the background does after any change of the vaults, a one-item edit included. */
  async function announceVaultChange(
    page: Awaited<ReturnType<typeof startContentScript>>,
  ): Promise<void> {
    await page.send({ type: "config.changed" })
    await vi.advanceTimersByTimeAsync(0)
  }

  const iconHost = () => document.querySelector("keyward-field-icons")

  it("ignores configuration notices from tabs and other extensions", async () => {
    const page = await startContentScript()
    ctx = page.ctx
    const tab = await fakeBrowser.tabs.create({ url: "https://example.com/" })
    for (const sender of [
      { id: "another-extension" },
      { id: fakeBrowser.runtime.id, tab },
    ]) {
      await Promise.all(
        await fakeBrowser.runtime.onMessage.trigger(
          { [CONTENT_MESSAGE]: 1, type: "config.changed" },
          sender,
          vi.fn(),
        ),
      )
    }
    await vi.advanceTimersByTimeAsync(0)
    expect(
      page.requests.filter(({ type }) => type === "content.init"),
    ).toHaveLength(1)
  })

  it("does not scan the page again when its configuration comes back the same", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const walks = countDocumentWalks()

    await announceVaultChange(page)
    const configurations = page.requests.filter(
      (request) => request.type === "content.init",
    )
    expect(configurations).toHaveLength(2)
    expect(walks()).toBe(0)
  })

  it("adds and takes away the code field's icon as the page's codes come and go, and keeps it otherwise", async () => {
    document.body.innerHTML = CODE_STEP
    const page = await startContentScript({ hasCodes: false })
    ctx = page.ctx
    await vi.advanceTimersByTimeAsync(0)
    expect(iconHost()).toBeNull()

    page.replies["content.hasCodes"] = true
    await announceVaultChange(page)
    expect(iconHost()).not.toBeNull()

    const walks = countDocumentWalks()
    await announceVaultChange(page)
    expect(iconHost()).not.toBeNull()
    expect(walks()).toBe(0)

    page.replies["content.hasCodes"] = false
    await announceVaultChange(page)
    expect(iconHost()).toBeNull()
  })
})

describe("placing the field icons", () => {
  /** The layout reads of the page's inputs while the icons are placed after a resize. */
  async function inputLayoutReadsOnResize(): Promise<number> {
    const reads = vi.mocked(HTMLElement.prototype.getBoundingClientRect)
    reads.mockClear()
    window.dispatchEvent(new Event("resize"))
    await vi.advanceTimersByTimeAsync(100)
    return reads.mock.contexts.filter(
      (element) => element instanceof HTMLInputElement,
    ).length
  }

  it("reads no layout for the fields that are not in use", async () => {
    document.body.innerHTML = SIGN_IN + SIGN_IN
    ;({ ctx } = await startContentScript({ config: { menuTrigger: "click" } }))
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(await inputLayoutReadsOnResize()).toBe(0)

    input("[name=password]").focus()
    expect(await inputLayoutReadsOnResize()).toBeGreaterThan(0)
  })

  it("leaves the fields without the icon and the menu while the menu is off, and still fills", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript({ config: { menuTrigger: "off" } })
    ctx = page.ctx
    focusByUser(input("[name=username]"))
    input("[name=username]").focus()
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(document.querySelector("keyward-field-icons")).toBeNull()
    expect(document.querySelector("iframe")).toBeNull()

    await page.send({
      type: "fill",
      origin: location.origin,
      username: "user@example.com",
      password: "{{SECRET_xbfqywla}}",
      fields: [],
      autoSubmit: false,
    })
    expect(input("[name=password]").value).toBe("{{SECRET_xbfqywla}}")
  })

  it("ends the icon where a wider right padding keeps room for the page's own control", async () => {
    document.body.innerHTML = `
      <form>
        <input name="username" style="padding: 0 43px 0 16px; border: 1px solid">
        <input type="password" name="password" style="padding: 0 12px">
      </form>`
    const shadowRoots = vi.spyOn(HTMLElement.prototype, "attachShadow")
    ;({ ctx } = await startContentScript({ config: { menuTrigger: "click" } }))
    const iconRoot = shadowRoots.mock.results[
      shadowRoots.mock.contexts.indexOf(
        document.querySelector("keyward-field-icons"),
      )
    ]?.value as ShadowRoot
    const shownIconLeft = async (field: HTMLInputElement) => {
      field.focus()
      await vi.advanceTimersByTimeAsync(100)
      return [...iconRoot.querySelectorAll("button")].find(
        (icon) => icon.style.display === "flex",
      )?.style.left
    }

    // Each field spans 10 to 210; the icon is 24 wide.
    expect(await shownIconLeft(input("[name=username]"))).toBe("142px")
    expect(await shownIconLeft(input("[name=password]"))).toBe("180px")
  })

  it("puts the icon after a narrow field and shows none for a field scrolled out of view", async () => {
    document.body.innerHTML = SIGN_IN
    const shadowRoots = vi.spyOn(HTMLElement.prototype, "attachShadow")
    ;({ ctx } = await startContentScript({ config: { menuTrigger: "click" } }))
    const iconRoot = shadowRoots.mock.results[
      shadowRoots.mock.contexts.indexOf(
        document.querySelector("keyward-field-icons"),
      )
    ]?.value as ShadowRoot
    const shownIconLeft = async (field: HTMLInputElement) => {
      field.focus()
      await vi.advanceTimersByTimeAsync(100)
      return [...iconRoot.querySelectorAll("button")].find(
        (icon) => icon.style.display === "flex",
      )?.style.left
    }
    const usernameField = input("[name=username]")
    const passwordField = input("[name=password]")
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(
      function (this: HTMLElement) {
        if (this === usernameField) return new DOMRect(10, 10, 60, 32)
        if (this === passwordField) return new DOMRect(10, -100, 200, 32)
        return new DOMRect(10, 10, 200, 32)
      },
    )

    // The field ends at 70; the icon keeps a gap of 6 after it.
    expect(await shownIconLeft(usernameField)).toBe("76px")
    expect(await shownIconLeft(passwordField)).toBeUndefined()
  })
})

const OTHER_ORIGIN = "https://other.example"

type FillMessage = Extract<ContentMessage, { type: "fill" }>

const TWO_SIGN_INS = `
  <form>
    <input name="first-username">
    <input type="password" name="first-password">
  </form>
  <form>
    <input name="second-username">
    <input type="password" name="second-password">
  </form>`

const SIGN_UP = `
  <form>
    <input type="email" name="email">
    <input type="password" name="password" autocomplete="new-password">
    <input type="password" name="confirm" autocomplete="new-password">
  </form>`

const CODE_BOXES = `
  <form>
    ${Array.from(
      { length: 6 },
      (_, index) =>
        `<input name="digit-${index}" maxlength="1" autocomplete="one-time-code">`,
    ).join("")}
  </form>`

/** The values of the page's fields that have one, by field name. */
function filled(): Record<string, string> {
  return Object.fromEntries(
    [...document.querySelectorAll("input")]
      .filter((field) => field.value)
      .map((field) => [field.name, field.value]),
  )
}

function menuIsOpen(): boolean {
  return document.querySelector("iframe") !== null
}

/**
 * Replaces happy-dom's ResizeObserver, which never reports, with one the test runs. The returned
 * function reports every watched element as laid out at the size of a text field, as the browser
 * does once the page shows it.
 */
function fakeResizeObservers(): () => void {
  const observers = new Set<FakeResizeObserver>()
  class FakeResizeObserver implements ResizeObserver {
    readonly targets = new Set<Element>()
    constructor(readonly callback: ResizeObserverCallback) {
      observers.add(this)
    }
    observe(target: Element): void {
      this.targets.add(target)
    }
    unobserve(target: Element): void {
      this.targets.delete(target)
    }
    disconnect(): void {
      this.targets.clear()
    }
  }
  vi.stubGlobal("ResizeObserver", FakeResizeObserver)
  const fieldSize: ResizeObserverSize = { inlineSize: 200, blockSize: 32 }
  return () => {
    for (const observer of observers) {
      const entries = [...observer.targets].map(
        (target): ResizeObserverEntry => ({
          target,
          contentRect: new DOMRect(0, 0, 200, 32),
          borderBoxSize: [fieldSize],
          contentBoxSize: [fieldSize],
          devicePixelContentBoxSize: [fieldSize],
        }),
      )
      if (entries.length > 0) observer.callback(entries, observer)
    }
  }
}

async function openMenuOn(field: HTMLInputElement): Promise<void> {
  focusByUser(field)
  await vi.advanceTimersByTimeAsync(0)
  expect(menuIsOpen()).toBe(true)
}

function login(origin = location.origin): FillMessage {
  return {
    type: "fill",
    origin,
    username: "user@example.com",
    password: "{{SECRET_xbfqywla}}",
    fields: [],
    autoSubmit: false,
  }
}

describe("filling a login", () => {
  it("does nothing for a frame that is now at another origin, not even close the menu", async () => {
    document.body.innerHTML = TWO_SIGN_INS
    const page = await startContentScript()
    ctx = page.ctx
    await openMenuOn(input("[name=second-username]"))

    await page.send(login(OTHER_ORIGIN))
    expect(filled()).toEqual({})
    expect(menuIsOpen()).toBe(true)
  })

  it("fills the form whose field has the menu, and closes the menu", async () => {
    document.body.innerHTML = TWO_SIGN_INS
    const page = await startContentScript()
    ctx = page.ctx
    await openMenuOn(input("[name=second-username]"))

    await page.send(login())
    expect(filled()).toEqual({
      "second-username": "user@example.com",
      "second-password": "{{SECRET_xbfqywla}}",
    })
    expect(menuIsOpen()).toBe(false)
  })

  it("fills the menu's form even when another field has the focus", async () => {
    document.body.innerHTML = TWO_SIGN_INS
    const page = await startContentScript()
    ctx = page.ctx
    await openMenuOn(input("[name=second-username]"))
    input("[name=first-password]").focus()

    await page.send(login())
    expect(filled()).toEqual({
      "second-username": "user@example.com",
      "second-password": "{{SECRET_xbfqywla}}",
    })
  })

  it("fills the form last used after its menu closed and the field lost the focus", async () => {
    document.body.innerHTML = TWO_SIGN_INS
    const page = await startContentScript()
    ctx = page.ctx
    await openMenuOn(input("[name=second-username]"))
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
    input("[name=second-username]").blur()
    expect(menuIsOpen()).toBe(false)

    await page.send(login())
    expect(filled()).toEqual({
      "second-username": "user@example.com",
      "second-password": "{{SECRET_xbfqywla}}",
    })
  })

  it("fills the focused field's form while no menu is open", async () => {
    document.body.innerHTML = TWO_SIGN_INS
    const page = await startContentScript({ config: { menuTrigger: "click" } })
    ctx = page.ctx
    input("[name=second-password]").focus()

    await page.send(login())
    expect(filled()).toEqual({
      "second-username": "user@example.com",
      "second-password": "{{SECRET_xbfqywla}}",
    })
  })

  it("fills the first form with a password when no field was used", async () => {
    document.body.innerHTML = TWO_SIGN_INS
    const page = await startContentScript()
    ctx = page.ctx

    await page.send(login())
    expect(filled()).toEqual({
      "first-username": "user@example.com",
      "first-password": "{{SECRET_xbfqywla}}",
    })
  })

  it("submits the form when the login asks for it", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const submitted = vi.fn((event: Event) => event.preventDefault())
    document.addEventListener("submit", submitted)

    await page.send({ ...login(), autoSubmit: true })
    expect(submitted).toHaveBeenCalledOnce()
  })

  it("leaves a form with a field still empty, such as a captcha, to the user", async () => {
    document.body.innerHTML = `
      <form>
        <input name="username">
        <input type="password" name="password">
        <input name="captcha" placeholder="Characters in the picture">
        <button>Sign in</button>
      </form>
      <form><input name="newsletter" type="email"></form>`
    const page = await startContentScript()
    ctx = page.ctx
    const submitted = vi.fn((event: Event) => event.preventDefault())
    document.addEventListener("submit", submitted)

    await page.send({ ...login(), autoSubmit: true })
    expect(submitted).not.toHaveBeenCalled()

    // An empty field of another form does not hold this one back.
    input("[name=captcha]").value = "x7k2"
    await page.send({ ...login(), autoSubmit: true })
    expect(submitted).toHaveBeenCalledOnce()
  })

  it("fills only the username of a login without a password and leaves the form to the user", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    input("[name=password]").value = "typed-by-the-user"
    const submitted = vi.fn((event: Event) => event.preventDefault())
    document.addEventListener("submit", submitted)

    await page.send({ ...login(), password: "", autoSubmit: true })
    expect(filled()).toEqual({
      username: "user@example.com",
      password: "typed-by-the-user",
    })
    expect(submitted).not.toHaveBeenCalled()
  })
})

describe("telling whether a login's password would be filled", () => {
  const USERNAME_STEP = `
    <form>
      <input type="email" name="identifier" autocomplete="username">
      <button>Next</button>
    </form>`

  it("says so for a form with a password field", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    await openMenuOn(input("[name=username]"))

    expect(await page.send({ type: "fillsPassword" })).toBe(true)
    expect(await page.send({ type: "fieldInfo" })).toMatchObject({
      fillsPassword: true,
    })
    expect(menuIsOpen()).toBe(true)
  })

  it("says not for the username step of a two-step sign-in", async () => {
    document.body.innerHTML = USERNAME_STEP
    const page = await startContentScript()
    ctx = page.ctx
    await openMenuOn(input("[name=identifier]"))

    expect(await page.send({ type: "fillsPassword" })).toBe(false)
    expect(await page.send({ type: "fieldInfo" })).toMatchObject({
      fillsPassword: false,
    })
  })

  it("says not while the step's password field is still hidden", async () => {
    document.body.innerHTML = `
      <form>
        <input type="email" name="identifier" autocomplete="username">
        <input type="password" name="password" style="display: none">
        <button>Next</button>
      </form>`
    const page = await startContentScript()
    ctx = page.ctx
    await openMenuOn(input("[name=identifier]"))

    expect(await page.send({ type: "fillsPassword" })).toBe(false)
  })

  it("says not while the step's password field sits in a box shut to no height", async () => {
    // As Apple's sign-in shows its first step: the password field keeps its size in a clipped box.
    document.body.innerHTML = `
      <form>
        <input type="text" id="account_name_text_field" autocomplete="username">
        <div aria-hidden="true">
          <div class="shut" style="overflow-x: hidden; overflow-y: hidden">
            <input type="password" id="password_text_field" tabindex="-1" autocomplete="current-password">
          </div>
        </div>
        <button>Continue</button>
      </form>`
    const layout = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
    layout.mockImplementation(function (this: HTMLElement) {
      return new DOMRect(10, 10, 200, this.classList.contains("shut") ? 0 : 32)
    })
    const page = await startContentScript()
    ctx = page.ctx
    await openMenuOn(input("#account_name_text_field"))

    expect(await page.send({ type: "fillsPassword" })).toBe(false)

    // The next step opens the box, and the field counts again.
    layout.mockReturnValue(new DOMRect(10, 10, 200, 32))
    expect(await page.send({ type: "fillsPassword" })).toBe(true)
  })

  it("answers for the form the menu is open on, not for another with a password field", async () => {
    document.body.innerHTML = USERNAME_STEP + SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    await openMenuOn(input("[name=identifier]"))

    expect(await page.send({ type: "fillsPassword" })).toBe(false)
  })
})

describe("opening the menu while an earlier opening waits for the background", () => {
  /** Moves the focus to a field as the user does, which opens its menu. */
  function moveFocusTo(field: HTMLInputElement): void {
    field.focus()
    focusByUser(field)
  }

  async function openOnFirstThenSecondForm() {
    document.body.innerHTML = TWO_SIGN_INS
    const page = await startContentScript({ holdMenuSessions: true })
    ctx = page.ctx
    moveFocusTo(input("[name=first-username]"))
    moveFocusTo(input("[name=second-password]"))
    return page
  }

  it("does not take the focus back to the field the user left", async () => {
    const page = await openOnFirstThenSecondForm()

    await page.answerMenuSession(0)
    expect(document.activeElement).toBe(input("[name=second-password]"))
    expect(menuIsOpen()).toBe(false)

    await page.answerMenuSession(1)
    expect(menuIsOpen()).toBe(true)
    await page.send(login())
    expect(filled()).toEqual({
      "second-username": "user@example.com",
      "second-password": "{{SECRET_xbfqywla}}",
    })
  })

  it("shows the menu of the field opened last when the answers arrive the other way round", async () => {
    const page = await openOnFirstThenSecondForm()

    await page.answerMenuSession(1)
    await page.answerMenuSession(0)
    expect(document.activeElement).toBe(input("[name=second-password]"))
    await page.send(login())
    expect(filled()).toEqual({
      "second-username": "user@example.com",
      "second-password": "{{SECRET_xbfqywla}}",
    })
  })
})

describe("filling a one-time code", () => {
  it("does nothing for a frame that is now at another origin", async () => {
    document.body.innerHTML = CODE_BOXES
    const page = await startContentScript({ hasCodes: true })
    ctx = page.ctx
    await vi.advanceTimersByTimeAsync(0)
    await openMenuOn(input("[name=digit-0]"))

    await page.send({ type: "fillCode", origin: OTHER_ORIGIN, code: "123456" })
    expect(filled()).toEqual({})
    expect(menuIsOpen()).toBe(true)
  })

  it("fills the boxes of the menu's field", async () => {
    document.body.innerHTML = CODE_BOXES
    const page = await startContentScript({ hasCodes: true })
    ctx = page.ctx
    await vi.advanceTimersByTimeAsync(0)
    await openMenuOn(input("[name=digit-0]"))

    await page.send({
      type: "fillCode",
      origin: location.origin,
      code: "123456",
    })
    expect(Object.values(filled())).toEqual(["1", "2", "3", "4", "5", "6"])
  })

  it("does not fill a field that does not take a code", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript({ hasCodes: true })
    ctx = page.ctx
    input("[name=password]").focus()

    await page.send({
      type: "fillCode",
      origin: location.origin,
      code: "123456",
    })
    expect(filled()).toEqual({})
  })
})

describe("filling a generated password", () => {
  const generated = (origin = location.origin) =>
    ({ type: "fillNew", origin, password: "{{SECRET_0rjx6wrn}}" }) as const

  it("fills nothing for a frame that is now at another origin", async () => {
    document.body.innerHTML = SIGN_UP
    const page = await startContentScript()
    ctx = page.ctx
    await openMenuOn(input("[name=password]"))

    expect(await page.send(generated(OTHER_ORIGIN))).toBe(false)
    expect(filled()).toEqual({})
    expect(menuIsOpen()).toBe(true)
  })

  it("does not overwrite an address typed while an alias request was pending or fill a replacement menu", async () => {
    document.body.innerHTML = SIGN_UP
    const page = await startContentScript()
    ctx = page.ctx
    await openMenuOn(input("[name=password]"))
    const signup = { token: "menu-token", email: "alias@example.test" }
    expect(
      await page.send({
        ...generated(),
        signup: { ...signup, token: "other" },
      }),
    ).toBe(false)
    const check = {
      type: "newPasswordRules",
      signupToken: "menu-token",
    } as const
    expect(await page.send(check)).toMatchObject({ signup: { email: true } })
    input("[name=email]").value = "mine@example.test"
    expect(await page.send(check)).toBeNull()
    expect(await page.send({ ...generated(), signup })).toBe(false)
    expect(filled()).toEqual({ email: "mine@example.test" })
  })

  it("never adds or replaces passwords when completing a registration", async () => {
    document.body.innerHTML = SIGN_UP
    const page = await startContentScript()
    ctx = page.ctx
    const password = input("[name=password]")
    await openMenuOn(password)
    const signup = { token: "menu-token", email: "mail@example.test" }
    password.value = "typed password"
    expect(await page.send({ ...generated(), signup })).toBe(false)
    const complete = {
      ...generated(),
      signup: { ...signup, identityOnly: true as const },
    }
    password.value = ""
    expect(await page.send(complete)).toBe(false)
    expect(filled()).toEqual({})
    password.value = "edited password"
    expect(await page.send(complete)).toBe(true)
    expect(filled()).toEqual({
      password: "edited password",
      email: "mail@example.test",
    })
  })

  it("fills the menu's field and its confirmation", async () => {
    document.body.innerHTML = SIGN_UP
    const page = await startContentScript()
    ctx = page.ctx
    await openMenuOn(input("[name=password]"))

    expect(await page.send(generated())).toBe(true)
    expect(filled()).toEqual({
      password: "{{SECRET_0rjx6wrn}}",
      confirm: "{{SECRET_0rjx6wrn}}",
    })
  })

  it("fills the menu's form even when a sign-in field has the focus", async () => {
    document.body.innerHTML = SIGN_UP + SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    await openMenuOn(input("[name=password][autocomplete=new-password]"))
    input("[name=password]:not([autocomplete])").focus()

    expect(await page.send(generated())).toBe(true)
    expect(filled()).toEqual({
      password: "{{SECRET_0rjx6wrn}}",
      confirm: "{{SECRET_0rjx6wrn}}",
    })
    expect(input("[name=password]:not([autocomplete])").value).toBe("")
  })

  it("fills a focused sign-in password field alone", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript({ config: { menuTrigger: "click" } })
    ctx = page.ctx
    input("[name=password]").focus()

    expect(await page.send(generated())).toBe(true)
    expect(filled()).toEqual({ password: "{{SECRET_0rjx6wrn}}" })
  })

  it("passes from a focused email field to its form's new password fields", async () => {
    document.body.innerHTML = SIGN_UP
    const page = await startContentScript({ config: { menuTrigger: "click" } })
    ctx = page.ctx
    input("[name=email]").focus()

    expect(await page.send(generated())).toBe(true)
    expect(filled()).toEqual({
      password: "{{SECRET_0rjx6wrn}}",
      confirm: "{{SECRET_0rjx6wrn}}",
    })
  })

  it("tells the background what its fields allow, when the menu opens and when asked", async () => {
    document.body.innerHTML = `
      <form>
        <input type="password" name="password" autocomplete="new-password" maxlength="20" passwordrules="required: digit;">
        <input type="password" name="confirm" autocomplete="new-password" minlength="8" maxlength="16">
      </form>`
    const page = await startContentScript()
    ctx = page.ctx
    await openMenuOn(input("[name=password]"))

    // The same password goes into both fields, so the stricter length limits apply.
    const fieldRules = {
      rules: "required: digit;",
      minLength: 8,
      maxLength: 16,
    }
    expect(
      page.requests.find((request) => request.type === "content.openMenu")
        ?.payload,
    ).toMatchObject({ newPassword: true, fieldRules })
    expect(await page.send({ type: "newPasswordRules" })).toEqual(fieldRules)
  })

  it("reports that no field took it when no field was used", async () => {
    document.body.innerHTML = SIGN_UP
    const page = await startContentScript()
    ctx = page.ctx

    expect(await page.send(generated())).toBe(false)
    expect(filled()).toEqual({})
  })
})

describe("moving keyboard focus between the field and the menu", () => {
  it("hands focus to the menu with the session token on a trusted ArrowDown, and returns it to the field", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    const iframe = document.querySelector("iframe")
    if (!iframe?.contentWindow) throw new Error("No menu iframe")
    const posted: unknown[] = []
    vi.spyOn(iframe.contentWindow, "postMessage").mockImplementation((data) =>
      posted.push(data),
    )
    iframe.dispatchEvent(new Event("load"))

    expect(posted[0]).toEqual({ keywardOverlay: expect.any(String) })
    const token = (posted[0] as { keywardOverlay: string }).keywardOverlay
    expect(posted.slice(1)).toEqual([
      { keywardMenuSize: { token, maxHeight: expect.any(Number) } },
    ])
    posted.length = 0

    // An untrusted ArrowDown from page script must not post the focus token.
    username.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    )
    expect(posted).toEqual([])

    // The frame takes the focus once it shows, which it does after it reports its height.
    username.dispatchEvent(
      trusted(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      ),
    )
    expect(posted).toEqual([])
    await page.send({ type: "menu.resize", height: 120 })
    expect(posted).toEqual([{ keywardOverlayFocus: token }])

    iframe.focus()
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(true)
    await page.send({ type: "menu.focusField" })
    expect(document.activeElement).toBe(username)
    expect(menuIsOpen()).toBe(true)

    iframe.focus()
    await page.send({ type: "menu.close", focusField: true })
    expect(menuIsOpen()).toBe(false)
    expect(document.activeElement).toBe(username)
  })

  it("keeps the focus in the field when the user types on before the menu shows", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    const iframe = document.querySelector("iframe")
    if (!iframe?.contentWindow) throw new Error("No menu iframe")
    const posted: unknown[] = []
    vi.spyOn(iframe.contentWindow, "postMessage").mockImplementation((data) =>
      posted.push(data),
    )
    iframe.dispatchEvent(new Event("load"))
    const typeInto = (value: string) => {
      username.value = value
      username.dispatchEvent(trusted(new Event("input", { bubbles: true })))
    }

    username.dispatchEvent(
      trusted(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      ),
    )
    typeInto("zz")
    await page.send({ type: "menu.resize", height: 0 })
    typeInto("")
    await page.send({ type: "menu.resize", height: 120 })
    expect(posted).not.toContainEqual({
      keywardOverlayFocus: expect.any(String),
    })
    expect(document.activeElement).toBe(username)
  })
})

describe("opening the menu from the keyboard", () => {
  const arrowDown = () =>
    trusted(
      new KeyboardEvent("keydown", {
        key: "ArrowDown",
        bubbles: true,
        cancelable: true,
      }),
    )

  it("opens on ArrowDown after Escape closed it, and keeps the key from the caret", async () => {
    document.body.innerHTML = SIGN_IN
    ;({ ctx } = await startContentScript())
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    username.dispatchEvent(
      trusted(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    )
    expect(menuIsOpen()).toBe(false)

    const key = arrowDown()
    username.dispatchEvent(key)
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(true)
    expect(key.defaultPrevented).toBe(true)
  })

  it("leaves ArrowDown to a field running the page's own suggestion list", async () => {
    document.body.innerHTML = SIGN_IN
    input("[name=username]").setAttribute("role", "combobox")
    ;({ ctx } = await startContentScript({ config: { menuTrigger: "click" } }))
    const key = arrowDown()
    input("[name=username]").dispatchEvent(key)
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(false)
    expect(key.defaultPrevented).toBe(false)

    input("[name=password]").dispatchEvent(arrowDown())
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(true)
  })
})

describe("moving the focus into the save prompt", () => {
  it("hands the focus to the open prompt with its token, and leaves it where it is without one", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const username = input("[name=username]")
    username.focus()
    await page.send({ type: "prompt.focus" })
    expect(document.activeElement).toBe(username)

    await page.send({ type: "prompt.show", token: "prompt-token" })
    const iframe = document.querySelector("iframe")
    if (!iframe?.contentWindow) throw new Error("No prompt iframe")
    const posted: unknown[] = []
    vi.spyOn(iframe.contentWindow, "postMessage").mockImplementation((data) =>
      posted.push(data),
    )
    iframe.dispatchEvent(new Event("load"))
    await page.send({ type: "prompt.resize", height: 240 })
    await page.send({ type: "prompt.focus" })
    expect(posted).toContainEqual({ keywardOverlayFocus: "prompt-token" })
    expect(document.activeElement).toBe(iframe)
  })

  /** Shows the prompt; `focus` then moves the focus into it, as the shortcut does. */
  async function showPrompt(
    page: Awaited<ReturnType<typeof startContentScript>>,
  ): Promise<{ focus: () => Promise<void> }> {
    await page.send({ type: "prompt.show", token: "prompt-token" })
    const iframe = document.querySelector("iframe")
    if (!iframe?.contentWindow) throw new Error("No prompt iframe")
    vi.spyOn(iframe.contentWindow, "postMessage").mockImplementation(() => {})
    iframe.dispatchEvent(new Event("load"))
    await page.send({ type: "prompt.resize", height: 240 })
    return {
      focus: async () => {
        await page.send({ type: "prompt.focus" })
        expect(document.activeElement).toBe(iframe)
      },
    }
  }

  it("gives the focus back to the page's field once the prompt that holds it closes", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    input("[name=username]").focus()
    const prompt = await showPrompt(page)
    const password = input("[name=password]")
    password.focus()
    await prompt.focus()

    await page.send({ type: "prompt.close" })
    expect(document.activeElement).toBe(password)
  })

  it("does not open the menu on the empty field it gives the focus back to", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const password = input("[name=password]")
    password.focus()
    const prompt = await showPrompt(page)
    await prompt.focus()
    // A browser reports the focus a script gives a field as a trusted focusin.
    const focusField = password.focus.bind(password)
    vi.spyOn(password, "focus").mockImplementation((options) => {
      focusField(options)
      focusByUser(password)
    })

    await page.send({ type: "prompt.close" })
    await vi.advanceTimersByTimeAsync(0)

    expect(document.activeElement).toBe(password)
    expect(menuIsOpen()).toBe(false)
    expect(page.requests.map((request) => request.type)).not.toContain(
      "content.openMenu",
    )
  })

  it("leaves the focus alone when the prompt no longer holds it as it closes", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const password = input("[name=password]")
    password.focus()
    const prompt = await showPrompt(page)
    await prompt.focus()
    // The user clicks an empty part of the page, which takes the focus to the body.
    document.querySelector("iframe")?.blur()
    expect(document.activeElement).toBe(document.body)

    await page.send({ type: "prompt.close" })
    expect(document.querySelector("iframe")).toBeNull()
    expect(document.activeElement).toBe(document.body)
  })
})

describe("opening the menu for a field the page focused itself", () => {
  it("opens for a field focused before the script started, as by autofocus", async () => {
    document.body.innerHTML = SIGN_IN
    input("[name=username]").focus()
    const page = await startContentScript()
    ctx = page.ctx
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(true)
  })

  it("opens once a scan finds a field focused as the page added it", async () => {
    const page = await startContentScript()
    ctx = page.ctx
    document.body.innerHTML = SIGN_IN
    const username = input("[name=username]")
    username.focus()
    focusByUser(username)
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(false)
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(menuIsOpen()).toBe(true)
  })

  it("waits for the user while the page is not the focused window", async () => {
    document.body.innerHTML = SIGN_IN
    input("[name=username]").focus()
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    const page = await startContentScript()
    ctx = page.ctx
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(menuIsOpen()).toBe(false)
  })
})

describe("fields in shadow roots", () => {
  /** A sign-in form in a shadow root of the given mode, as a web component puts it. */
  function signInInShadowRoot(mode: ShadowRootMode): ShadowRoot {
    const host = document.createElement("div")
    document.body.append(host)
    const root = host.attachShadow({ mode })
    root.innerHTML = SIGN_IN
    return root
  }

  function fieldIn(root: ShadowRoot, name: string): HTMLInputElement {
    const found = root.querySelector<HTMLInputElement>(`[name=${name}]`)
    if (!found) throw new Error(`No ${name} in the shadow root`)
    return found
  }

  it("opens the menu for a field in a closed shadow root", async () => {
    const root = signInInShadowRoot("closed")
    const page = await startContentScript()
    ctx = page.ctx
    const username = fieldIn(root, "username")
    username.focus()
    await openMenuOn(username)
  })

  it("follows the focus from field to field within one shadow root", async () => {
    const root = signInInShadowRoot("open")
    const page = await startContentScript()
    ctx = page.ctx
    const username = fieldIn(root, "username")
    username.focus()
    await openMenuOn(username)
    // Within one shadow root the browser delivers the focus change to the root, not the document.
    const password = fieldIn(root, "password")
    password.focus()
    password.dispatchEvent(
      trusted(new FocusEvent("focusin", { bubbles: true, composed: false })),
    )
    await vi.advanceTimersByTimeAsync(0)
    const openings = page.requests.filter(
      (request) => request.type === "content.openMenu",
    )
    expect(openings).toHaveLength(2)
    expect(menuIsOpen()).toBe(true)
  })

  it("keeps the menu open while the focus is on the field's icon", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    const iconHost = document.querySelector("keyward-field-icons")
    const iconRoot =
      iconHost &&
      fakeBrowser.dom.openOrClosedShadowRoot(iconHost as HTMLElement)
    const icon = (iconRoot as ShadowRoot | null)?.querySelector("button")
    if (!icon) throw new Error("No field icon")
    icon.focus()
    username.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(true)
  })
})

describe("closing the menu when its field loses the focus", () => {
  it("closes when the focus moves on to the page, as with the Tab key", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    document.querySelector("button")?.focus()
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(false)
  })

  it("closes when the field's frame loses the focus, as on a click outside a sign-in iframe", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    username.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(false)
  })

  it("stays open while the focus is in the menu", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    document.querySelector("iframe")?.focus()
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(true)
  })

  it("temporarily sets autocomplete=off while open and restores it on close", async () => {
    document.body.innerHTML = `
      <form>
        <input name="username" autocomplete="username">
        <input type="password" name="password">
      </form>`
    const page = await startContentScript()
    ctx = page.ctx
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    expect(username.getAttribute("autocomplete")).toBe("off")

    await page.send({ type: "menu.close" })
    expect(username.getAttribute("autocomplete")).toBe("username")
  })

  it("keeps autocomplete=new-password classification across page rescan while menu is open", async () => {
    document.body.innerHTML = `
      <form>
        <input type="text" placeholder="Email">
        <input type="password" autocomplete="new-password" placeholder="Password">
      </form>`
    const page = await startContentScript()
    ctx = page.ctx
    const password = input("[type=password]")
    password.focus()
    await openMenuOn(password)
    expect(password.getAttribute("autocomplete")).toBe("off")

    // Simulate a live page mutation (such as validation UI or ticker updates) triggering a rescan
    // and focus moving into the inline menu iframe when the user clicks the suggestion.
    const notice = document.createElement("div")
    document.body.append(notice)
    await vi.advanceTimersByTimeAsync(400)
    document.querySelector("iframe")?.focus()

    expect(
      await page.send({
        type: "fillNew",
        origin: location.origin,
        password: "{{SECRET_0rjx6wrn}}",
      }),
    ).toBe(true)
    expect(password.value).toBe("{{SECRET_0rjx6wrn}}")
    expect(password.getAttribute("autocomplete")).toBe("new-password")
  })

  it("keeps autocomplete=one-time-code classification across page rescan while menu is open", async () => {
    document.body.innerHTML = `
      <form>
        <input type="text" autocomplete="one-time-code">
      </form>`
    const page = await startContentScript({ hasCodes: true })
    ctx = page.ctx
    const code = input("input")
    code.focus()
    await openMenuOn(code)
    expect(code.getAttribute("autocomplete")).toBe("off")

    document.body.append(document.createElement("span"))
    await vi.advanceTimersByTimeAsync(400)
    document.querySelector("iframe")?.focus()

    await page.send({
      type: "fillCode",
      origin: location.origin,
      code: "654321",
    })
    expect(code.value).toBe("654321")
    expect(code.getAttribute("autocomplete")).toBe("one-time-code")
  })

  it("preserves a new autocomplete value written by the page while the menu is open", async () => {
    document.body.innerHTML = `
      <form>
        <input name="username" autocomplete="username">
        <input type="password" name="password">
      </form>`
    const page = await startContentScript()
    ctx = page.ctx
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    username.setAttribute("autocomplete", "email")

    await page.send({ type: "menu.close" })
    expect(username.getAttribute("autocomplete")).toBe("email")
  })

  it("closes the menu when the user types and reopens when cleared or clicked again", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    expect(menuIsOpen()).toBe(true)

    username.value = "a"
    username.dispatchEvent(new Event("input", { bubbles: true }))
    expect(menuIsOpen()).toBe(false)

    username.value = ""
    username.dispatchEvent(new Event("input", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(true)

    username.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    )
    expect(menuIsOpen()).toBe(false)

    username.dispatchEvent(
      trusted(new MouseEvent("click", { bubbles: true, composed: true })),
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(true)
  })

  it("detects inputs whose readonly attribute is removed on focus", async () => {
    document.body.innerHTML = `
      <form>
        <input name="username" readonly>
        <input type="password" name="password" readonly>
        <button>Sign in</button>
      </form>`
    const page = await startContentScript()
    ctx = page.ctx
    const username = input("[name=username]")
    username.focus()
    focusByUser(username)
    username.removeAttribute("readonly")
    input("[name=password]").removeAttribute("readonly")
    await vi.advanceTimersByTimeAsync(400)
    expect(menuIsOpen()).toBe(true)
  })

  it("mounts the inline menu inside an open dialog or ARIA modal", async () => {
    document.body.innerHTML = `
      <div id="modal" role="dialog" aria-modal="true">
        <form>
          <input name="username">
          <input type="password" name="password">
        </form>
      </div>`
    const page = await startContentScript()
    ctx = page.ctx
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    const modal = document.querySelector("#modal")
    const iframe = document.querySelector("iframe")
    expect(iframe).not.toBeNull()
    expect(modal?.contains(iframe)).toBe(true)
  })

  it("aborts cleanly without throwing when extension context invalidates before reinjection", async () => {
    document.body.innerHTML = `
      <div id="host">
        <form>
          <input name="username">
          <input type="password" name="password">
        </form>
      </div>`
    const page = await startContentScript()
    ctx = page.ctx
    vi.spyOn(fakeBrowser.dom, "openOrClosedShadowRoot").mockImplementation(
      () => {
        throw new Error("Extension context invalidated.")
      },
    )
    const runtime = fakeBrowser.runtime as { id?: string }
    const originalId = runtime.id
    try {
      runtime.id = undefined
      document.body.append(document.createElement("div"))
      expect(() => vi.advanceTimersByTime(1500)).not.toThrow()
      expect(page.ctx.isInvalid).toBe(true)
      expect(document.querySelector("keyward-field-icons")).toBeNull()
    } finally {
      runtime.id = originalId
    }
  })

  it("stops Escape propagation when closing the menu so site modals stay open", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    const modalEscape = vi.fn()
    document.addEventListener("keydown", modalEscape)

    username.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    )
    expect(menuIsOpen()).toBe(false)
    expect(modalEscape).not.toHaveBeenCalled()
  })
})
describe("native field actions", () => {
  it("uses the chosen username for both filling and saving, and excludes ignored passwords", async () => {
    document.body.innerHTML =
      '<form><input id="uid"><input type="email" name="email"><input type="password" name="password"></form>'
    const user = input("#uid")
    const password = input("[name=password]")
    const usernameRule = {
      key: fieldKey(user) ?? "",
      role: "username" as const,
    }
    const page = await startContentScript({
      config: { fieldRoles: [usernameRule] },
    })
    ctx = page.ctx
    password.focus()
    await page.send({
      type: "fill",
      origin: location.origin,
      username: "chosen",
      password: "test",
      fields: [],
      autoSubmit: false,
    })
    expect(user.value).toBe("chosen")
    expect(input("[name=email]").value).toBe("")
    expect(credentialsAround(password)?.username).toBe("chosen")
    page.replies["content.init"] = {
      ...(page.replies["content.init"] as object),
      fieldRoles: [usernameRule, { key: fieldKey(password), role: "unknown" }],
    }
    await page.send({ type: "config.changed" })
    await vi.advanceTimersByTimeAsync(10)
    expect(credentialsAround(password)?.password).toBe("")
    await page.send({
      type: "fill",
      origin: location.origin,
      username: "chosen",
      password: "replacement",
      fields: [],
      autoSubmit: false,
    })
    expect(password.value).toBe("test")
  })
  it("only fills the trusted right-click target and rejects a changed field", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    const user = input("[name=username]")
    const password = input("[name=password]")
    const origin = location.origin
    const inspect = () => page.send({ type: "inspectField", origin })
    const pick = (field: HTMLInputElement) =>
      field.dispatchEvent(
        trusted(new MouseEvent("contextmenu", { bubbles: true })),
      )
    user.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }))
    expect(await inspect()).toBe(false)
    pick(user)
    expect(
      await page.send({
        type: "setFieldRole",
        origin,
        role: "currentPassword",
      }),
    ).toBe(false)
    const result = (await inspect()) as { kind: string; token: string }
    expect(result.kind).toBe("username")
    expect(
      await page.send({
        type: "fillField",
        origin,
        kind: "username",
        value: "user",
        token: result.token,
      }),
    ).toBe(true)
    expect(user.value).toBe("user")
    expect(password.value).toBe("")
    pick(password)
    const { token } = (await inspect()) as { token: string }
    password.type = "text"
    expect(
      await page.send({
        type: "fillField",
        origin,
        kind: "password",
        value: "secret",
        token,
      }),
    ).toBe(false)
    expect(password.value).toBe("")
  })

  it("remembers only a unique field identity and applies the new role on reload", async () => {
    document.body.innerHTML =
      '<input id="unusual" value="never-store"><input name="duplicate"><input name="duplicate">'
    const page = await startContentScript()
    ctx = page.ctx
    const origin = location.origin
    const pick = (field: HTMLInputElement) =>
      field.dispatchEvent(
        trusted(new MouseEvent("contextmenu", { bubbles: true })),
      )
    const choose = () =>
      page.send({ type: "setFieldRole", origin, role: "username" })
    pick(input("#unusual"))
    const key = await choose()
    expect(key).toBe('["text","unusual","","",""]')
    page.replies["content.init"] = {
      ...(page.replies["content.init"] as object),
      fieldRoles: [{ key, role: "username" }],
    }
    await page.send({ type: "config.changed" })
    await vi.advanceTimersByTimeAsync(10)
    pick(input("#unusual"))
    expect(await page.send({ type: "inspectField", origin })).toMatchObject({
      kind: "username",
    })
    pick(input("[name=duplicate]"))
    expect(await choose()).toBeNull()
    expect(await page.send({ type: "inspectField", origin })).toMatchObject({
      kind: "username",
    })
  })

  it("returns the right-clicked field's identifier when asked", async () => {
    document.body.innerHTML = `
      <form>
        <input id="org-tenant" name="tenant">
        <input type="password" name="password">
      </form>`
    const page = await startContentScript()
    ctx = page.ctx
    const tenant = input("#org-tenant")
    tenant.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }))
    expect(await page.send({ type: "elementIdentifier" })).toBe("org-tenant")
  })
})

describe("naming the overlay frames", () => {
  it("names the menu's frame in the language of the settings", async () => {
    document.body.innerHTML = SIGN_IN
    ;({ ctx } = await startContentScript({ config: { language: "zh-CN" } }))
    await openMenuOn(input("[name=username]"))
    expect(document.querySelector("iframe")?.title).toBe("Keyward 密码菜单")
  })

  it("names the save prompt's frame", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    ctx = page.ctx
    await page.send({ type: "prompt.show", token: "prompt-token" })
    expect(document.querySelector("iframe")?.title).toBe("Keyward save prompt")
  })
})
