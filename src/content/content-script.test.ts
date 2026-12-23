// @vitest-environment happy-dom
// @vitest-environment-options {"settings": {"enableIframePageLoading": true, "navigation": {"disableChildFrameNavigation": true}}}
import { describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { CONTENT_MESSAGE } from "@/background/api"
import {
  focusByUser,
  input,
  menuIsOpen,
  openMenuOn,
  SETTLE_MS,
  SIGN_IN,
  setupContentScript,
} from "./content-script-fixture"
import { countDocumentWalks, trusted } from "./test-support"

const startContentScript = setupContentScript()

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

describe("watching the page for fields", () => {
  it("does not scan again for the field icons it adds", async () => {
    document.body.innerHTML = SIGN_IN
    const walks = countDocumentWalks()
    await startContentScript()
    const walksOfFirstScan = walks()
    expect(document.querySelector("keyward-field-icons")).not.toBeNull()

    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(walks()).toBe(walksOfFirstScan)
  })

  it("does not scan again while its menu opens, moves and grows", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    const walks = countDocumentWalks()

    focusByUser(input("[name=username]"))
    await vi.advanceTimersByTimeAsync(0)
    expect(document.querySelector("iframe")).not.toBeNull()
    await page.send({ type: "menu.resize", token: "menu-token", height: 120 })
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
    await startContentScript()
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
    await startContentScript()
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
    await startContentScript()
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
    await startContentScript()

    document.querySelector(".modal")?.classList.add("open")
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    const username = root.querySelector<HTMLInputElement>("[name=username]")
    if (!username) throw new Error("No username field")
    await openMenuOn(username)
  })

  it("drops the fields the page removes", async () => {
    document.body.innerHTML = `<div class="dialog">${SIGN_IN}</div>`
    const page = await startContentScript()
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

  it("avoids idle icon work before a login form arrives and after it disappears", async () => {
    const create = vi.spyOn(document, "createElement")
    const frame = vi.spyOn(window, "requestAnimationFrame")
    await startContentScript({ config: { menuTrigger: "click" } })
    expect(
      create.mock.calls.some(([tag]) => tag === "keyward-field-icons"),
    ).toBe(false)
    async function countFrames() {
      frame.mockClear()
      window.dispatchEvent(new Event("resize"))
      await vi.advanceTimersByTimeAsync(2200)
      return frame.mock.calls.length
    }
    expect(await countFrames()).toBe(0)
    document.body.innerHTML = SIGN_IN
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(await countFrames()).toBeGreaterThan(0)
    document.querySelector("form")?.remove()
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(await countFrames()).toBe(0)
  })

  it("reads no layout for the fields that are not in use", async () => {
    document.body.innerHTML = SIGN_IN + SIGN_IN
    await startContentScript({ config: { menuTrigger: "click" } })
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(await inputLayoutReadsOnResize()).toBe(0)

    input("[name=password]").focus()
    expect(await inputLayoutReadsOnResize()).toBeGreaterThan(0)
  })

  it("leaves the fields without the icon and the menu while the menu is off, and still fills", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript({ config: { menuTrigger: "off" } })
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
    await startContentScript({ config: { menuTrigger: "click" } })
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

  describe("on a field that moves without a scroll, as in a dialog sliding in", () => {
    let top = 0
    let width = 200

    async function focusMovingField() {
      top = 100
      width = 200
      document.body.innerHTML = SIGN_IN
      const shadowRoots = vi.spyOn(HTMLElement.prototype, "attachShadow")
      await startContentScript({ config: { menuTrigger: "click" } })
      const field = input("[name=username]")
      vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(
        function (this: HTMLElement) {
          return this === field
            ? new DOMRect(10, top, width, width && 32)
            : new DOMRect(10, 10, 200, 32)
        },
      )
      field.focus()
      await vi.advanceTimersByTimeAsync(20)
      const host = document.querySelector("keyward-field-icons")
      const root = shadowRoots.mock.results[
        shadowRoots.mock.contexts.indexOf(host)
      ]?.value as ShadowRoot
      const icon = [...root.querySelectorAll("button")].find(
        ({ style }) => style.display === "flex",
      )
      if (!icon) throw new Error("No icon shows")
      return icon
    }

    it("keeps the icon on it, and hides the icon once the field is gone", async () => {
      const icon = await focusMovingField()
      for (let step = 0; step < 6; step++) {
        top -= 10
        await vi.advanceTimersByTimeAsync(20)
        const moved = 100 - top
        expect(icon.style.translate).toBe(`0px -${moved}px`)
      }
      width = 0
      await vi.advanceTimersByTimeAsync(50)
      expect(icon.style.display).toBe("none")
    })

    it("keeps the icon on it when the page scrolls while the field rests for a moment", async () => {
      const icon = await focusMovingField()
      window.dispatchEvent(new Event("scroll"))
      await vi.advanceTimersByTimeAsync(20)
      top -= 10
      await vi.advanceTimersByTimeAsync(20)
      expect(icon.style.translate).toBe("0px -10px")
    })

    it("follows it again in a dialog that slides in once more from the same place", async () => {
      const icon = await focusMovingField()
      await vi.advanceTimersByTimeAsync(200)
      const field = input("[name=username]")
      field.blur()
      await vi.advanceTimersByTimeAsync(20)
      field.focus()
      await vi.advanceTimersByTimeAsync(20)
      top -= 10
      await vi.advanceTimersByTimeAsync(20)
      expect(icon.style.translate).toBe("0px -10px")
    })

    it("stops checking the field once it holds still", async () => {
      await focusMovingField()
      await vi.advanceTimersByTimeAsync(500)
      const frames = vi.spyOn(window, "requestAnimationFrame")
      await vi.advanceTimersByTimeAsync(5000)
      // One for each regular refresh.
      expect(frames.mock.calls.length).toBeLessThanOrEqual(5)
    })
  })

  it("puts the icon after a narrow field and shows none for a field scrolled out of view", async () => {
    document.body.innerHTML = SIGN_IN
    const shadowRoots = vi.spyOn(HTMLElement.prototype, "attachShadow")
    await startContentScript({ config: { menuTrigger: "click" } })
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
    await startContentScript()
    const username = fieldIn(root, "username")
    username.focus()
    await openMenuOn(username)
  })

  it("follows the focus from field to field within one shadow root", async () => {
    const root = signInInShadowRoot("open")
    const page = await startContentScript()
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
    await startContentScript()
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
