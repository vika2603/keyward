// @vitest-environment happy-dom
// @vitest-environment-options {"settings": {"enableIframePageLoading": true, "navigation": {"disableChildFrameNavigation": true}}}
import { describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  filled,
  focusByUser,
  input,
  login,
  menuIsOpen,
  openMenuOn,
  SETTLE_MS,
  SIGN_IN,
  setupContentScript,
  TWO_SIGN_INS,
} from "./content-script-fixture"
import { trusted } from "./test-support"

const startContentScript = setupContentScript()

/** Adds the rest of a sign-up form, which shows that the password in it is a new one. */
function completeSignUp(): void {
  document.querySelector("form")?.insertAdjacentHTML(
    "beforeend",
    `<input type="password" name="confirm-password" placeholder="Confirm password">
      <button>Create account</button>`,
  )
}

const menuRequests = (page: Awaited<ReturnType<typeof startContentScript>>) =>
  page.requests.flatMap((request) =>
    request.type === "content.openMenu" ? [request.payload] : [],
  )

describe("opening the menu while an earlier opening waits for the background", () => {
  /** Moves the focus to a field as the user does, which opens its menu. */
  function moveFocusTo(field: HTMLInputElement): void {
    field.focus()
    focusByUser(field)
  }

  async function openOnFirstThenSecondForm() {
    document.body.innerHTML = TWO_SIGN_INS
    const page = await startContentScript({ holdMenuSessions: true })
    moveFocusTo(input("[name=first-username]"))
    moveFocusTo(input("[name=second-password]"))
    return page
  }

  it("discards an opening that answers after the user submits the form", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript({ holdMenuSessions: true })
    const username = input("[name=username]")
    username.value = "user@example.com"
    input("[name=password]").value = "submitted-password"
    moveFocusTo(input("[name=password]"))
    // Filled fields open from an explicit keyboard action.
    input("[name=password]").dispatchEvent(
      trusted(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      ),
    )
    const form = document.querySelector("form")
    if (!form) throw new Error("No form in the page")
    form.dispatchEvent(trusted(new Event("submit", { bubbles: true })))
    expect(
      page.requests.some((request) => request.type === "content.submitted"),
    ).toBe(true)

    await page.answerMenuSession(0)
    expect(menuIsOpen()).toBe(false)
  })

  it("requests one session while repeated focus and ArrowDown events wait for the first reply", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript({ holdMenuSessions: true })
    const username = input("[name=username]")
    moveFocusTo(username)
    focusByUser(username)
    username.dispatchEvent(
      trusted(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      ),
    )
    expect(
      page.requests.filter((request) => request.type === "content.openMenu"),
    ).toHaveLength(1)

    await page.answerMenuSession(0)
    expect(menuIsOpen()).toBe(true)
  })

  it("uses the latest username when typing overtakes the opening, without taking focus", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript({ holdMenuSessions: true })
    const field = input("[name=username]")
    moveFocusTo(field)
    field.dispatchEvent(
      trusted(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      ),
    )
    for (const text of ["a", "ann"]) {
      field.value = text
      field.dispatchEvent(trusted(new Event("input", { bubbles: true })))
    }
    await page.answerMenuSession(0)
    expect(menuRequests(page)).toHaveLength(1)
    const iframe = document.querySelector("iframe")
    if (!iframe?.contentWindow) throw new Error("No menu iframe")
    const post = vi
      .spyOn(iframe.contentWindow, "postMessage")
      .mockImplementation(() => {})
    iframe.dispatchEvent(new Event("load"))
    await page.send({ type: "menu.resize", token: "menu-token", height: 120 })
    expect(post.mock.calls.map(([message]) => message)).toContainEqual({
      keywardOverlayQuery: {
        token: "menu-token",
        query: "ann",
        requested: false,
      },
    })
    expect(document.activeElement).toBe(field)
  })

  it.each(["typing a password", "pressing Escape"])(
    "cancels a delayed opening after %s",
    async (action) => {
      document.body.innerHTML = SIGN_IN
      const page = await startContentScript({ holdMenuSessions: true })
      const field = input("[name=password]")
      moveFocusTo(field)
      if (action === "typing a password") {
        field.value = "typed"
        field.dispatchEvent(trusted(new Event("input", { bubbles: true })))
      } else {
        field.dispatchEvent(
          trusted(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
          ),
        )
      }
      await page.answerMenuSession(0)
      expect(menuIsOpen()).toBe(false)
      expect(document.activeElement).toBe(field)
    },
  )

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

  it("leaves the focus on the control the page moved it to in the meantime", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript({ holdMenuSessions: true })
    moveFocusTo(input("[name=username]"))
    const button = document.querySelector("button")
    button?.focus()

    await page.answerMenuSession(0)
    expect(document.activeElement).toBe(button)
    expect(menuIsOpen()).toBe(false)
  })

  it("asks again when a scan finds the field to be of another kind before the first reply", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript({ holdMenuSessions: true })
    moveFocusTo(input("[name=password]"))
    completeSignUp()
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    await page.answerMenuSession(1)
    expect(menuIsOpen()).toBe(true)
    expect(menuRequests(page)).toEqual([
      expect.objectContaining({ newPassword: false }),
      expect.objectContaining({ newPassword: true }),
    ])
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

describe("moving keyboard focus between the field and the menu", () => {
  it("skips repeated layout reads while the menu has no suggestions and resumes when visible", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    const iframe = document.querySelector("iframe")
    if (!iframe) throw new Error("No menu iframe")
    const reads = vi.mocked(HTMLElement.prototype.getBoundingClientRect)
    await page.send({ type: "menu.resize", token: "menu-token", height: 0 })
    reads.mockClear()
    await vi.advanceTimersByTimeAsync(160)
    expect(reads.mock.contexts).not.toContain(iframe)
    await page.send({ type: "menu.resize", token: "menu-token", height: 120 })
    reads.mockClear()
    await vi.advanceTimersByTimeAsync(160)
    expect(reads.mock.contexts).toContain(iframe)
  })

  it("hands focus to the menu with the session token on a trusted ArrowDown, and returns it to the field", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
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
    expect(posted).toEqual([
      { keywardOverlayQuery: { token, query: "", requested: true } },
    ])
    posted.length = 0
    await page.send({ type: "menu.resize", token: "menu-token", height: 120 })
    expect(posted).toEqual([{ keywardOverlayFocus: token }])

    iframe.focus()
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(true)
    await page.send({ type: "menu.focusField", token: "menu-token" })
    expect(document.activeElement).toBe(username)
    expect(menuIsOpen()).toBe(true)

    iframe.focus()
    await page.send({
      type: "menu.close",
      token: "menu-token",
      focusField: true,
    })
    expect(menuIsOpen()).toBe(false)
    expect(document.activeElement).toBe(username)
  })

  it("keeps the focus in the field when the user types on before the menu shows", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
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
    await page.send({ type: "menu.resize", token: "menu-token", height: 0 })
    typeInto("")
    await page.send({ type: "menu.resize", token: "menu-token", height: 120 })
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
    await startContentScript()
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
    await startContentScript({ config: { menuTrigger: "click" } })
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
    await startContentScript()
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(true)
  })

  it("opens at once for a field the page adds and focuses in one step", async () => {
    await startContentScript()
    document.body.innerHTML = SIGN_IN
    const username = input("[name=username]")
    username.focus()
    focusByUser(username)
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(true)
  })

  it("opens a little later for one that is still hidden as it gets the focus", async () => {
    await startContentScript()
    document.body.innerHTML = SIGN_IN
    const username = input("[name=username]")
    const box = vi
      .spyOn(username, "getBoundingClientRect")
      .mockReturnValue(new DOMRect())
    username.focus()
    focusByUser(username)
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(false)
    box.mockReturnValue(new DOMRect(10, 10, 200, 32))
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(menuIsOpen()).toBe(true)
  })

  it("opens as soon as the field shows when the page focuses it while it fades in", async () => {
    await startContentScript()
    document.body.innerHTML = `<div style="opacity: 0">${SIGN_IN}</div>`
    const username = input("[name=username]")
    username.focus()
    focusByUser(username)
    await vi.advanceTimersByTimeAsync(40)
    expect(menuIsOpen()).toBe(false)
    document.querySelector("div")?.style.setProperty("opacity", "0.2")
    await vi.advanceTimersByTimeAsync(40)
    expect(menuIsOpen()).toBe(true)
  })

  it("offers a new password once the rest of the form shows that the field takes one", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    const password = input("[name=password]")
    password.focus()
    await openMenuOn(password)
    completeSignUp()
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(menuIsOpen()).toBe(true)
    expect(menuRequests(page)).toEqual([
      expect.objectContaining({ newPassword: false }),
      expect.objectContaining({ newPassword: true }),
    ])
    document.body.append(document.createElement("p"))
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(menuRequests(page)).toHaveLength(2)
  })

  it("looks for no fields where Keyward is off", async () => {
    await startContentScript({ config: { active: false } })
    document.body.innerHTML = SIGN_IN
    const username = input("[name=username]")
    username.focus()
    focusByUser(username)
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(menuIsOpen()).toBe(false)
    expect(document.querySelector("keyward-field-icons")).toBeNull()
  })

  it("waits for the user while the page is not the focused window", async () => {
    document.body.innerHTML = SIGN_IN
    input("[name=username]").focus()
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    await startContentScript()
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(menuIsOpen()).toBe(false)
  })
})

describe("closing the menu when its field loses the focus", () => {
  it("closes when the focus moves on to the page, as with the Tab key", async () => {
    document.body.innerHTML = SIGN_IN
    await startContentScript()
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    document.querySelector("button")?.focus()
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(false)
  })

  it("closes when the field's frame loses the focus, as on a click outside a sign-in iframe", async () => {
    document.body.innerHTML = SIGN_IN
    await startContentScript()
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    username.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
    await vi.advanceTimersByTimeAsync(0)
    expect(menuIsOpen()).toBe(false)
  })

  it.each([
    ["leaves the focus to the page", false],
    ["focuses it again", true],
  ])(
    "stays open on the copy a page renders of its focused field when it %s",
    async (_what, focuses) => {
      document.body.innerHTML = SIGN_IN
      const page = await startContentScript()
      const username = input("[name=username]")
      username.focus()
      await openMenuOn(username)
      const frame = document.querySelector("iframe")

      // The browser takes the focus from a field before the page removes it.
      username.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
      document
        .querySelector("form")
        ?.replaceWith(document.createRange().createContextualFragment(SIGN_IN))
      const copy = input("[name=username]")
      expect(copy).not.toBe(username)
      if (focuses) {
        copy.focus()
        focusByUser(copy)
      }
      await vi.advanceTimersByTimeAsync(SETTLE_MS)
      expect(document.querySelector("iframe")).toBe(frame)
      expect(
        page.requests.filter(({ type }) => type === "content.openMenu"),
      ).toHaveLength(1)
    },
  )

  it("closes when the page renders the field again as the focus moves on to another control", async () => {
    document.body.innerHTML = SIGN_IN
    await startContentScript()
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    document.querySelector("button")?.focus()
    username.replaceWith(username.cloneNode())
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(menuIsOpen()).toBe(false)
  })

  it("stays open while the focus is in the menu", async () => {
    document.body.innerHTML = SIGN_IN
    await startContentScript()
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
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    expect(username.getAttribute("autocomplete")).toBe("off")

    await page.send({ type: "menu.close", token: "menu-token" })
    expect(username.getAttribute("autocomplete")).toBe("username")
  })

  it("keeps autocomplete=new-password classification across page rescan while menu is open", async () => {
    document.body.innerHTML = `
      <form>
        <input type="text" placeholder="Email">
        <input type="password" autocomplete="new-password" placeholder="Password">
      </form>`
    const page = await startContentScript()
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
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    username.setAttribute("autocomplete", "email")

    await page.send({ type: "menu.close", token: "menu-token" })
    expect(username.getAttribute("autocomplete")).toBe("email")
  })

  it("closes the menu when the user types and reopens when cleared or clicked again", async () => {
    document.body.innerHTML = SIGN_IN
    await startContentScript()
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
    await startContentScript()
    const username = input("[name=username]")
    username.focus()
    focusByUser(username)
    username.removeAttribute("readonly")
    input("[name=password]").removeAttribute("readonly")
    await vi.advanceTimersByTimeAsync(400)
    expect(menuIsOpen()).toBe(true)
  })

  it("mounts the inline menu inside an ARIA modal", async () => {
    document.body.innerHTML = `
      <div id="modal" role="dialog" aria-modal="true">
        <form>
          <input name="username">
          <input type="password" name="password">
        </form>
      </div>`
    await startContentScript()
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    const modal = document.querySelector("#modal")
    const iframe = document.querySelector("iframe")
    expect(iframe).not.toBeNull()
    expect(modal?.contains(iframe)).toBe(true)
  })

  it("keeps icons in the native dialog and the menu in the nested ARIA modal", async () => {
    document.body.innerHTML = `
      <dialog open>
        <div role="alertdialog" aria-modal="true">${SIGN_IN}</div>
      </dialog>`
    await startContentScript()
    const username = input("[name=username]")
    username.focus()
    await openMenuOn(username)
    expect(
      document.querySelector("dialog > keyward-field-icons"),
    ).not.toBeNull()
    expect(document.querySelector('[role="alertdialog"] iframe')).not.toBeNull()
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

  it.each([0, 120])(
    "only consumes Escape when a menu is visible (height %i)",
    async (height) => {
      document.body.innerHTML = SIGN_IN
      const page = await startContentScript()
      const username = input("[name=username]")
      username.focus()
      await openMenuOn(username)
      await page.send({ type: "menu.resize", token: "menu-token", height })
      const modalEscape = vi.fn()
      document.addEventListener("keydown", modalEscape)

      username.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      )
      document.removeEventListener("keydown", modalEscape)
      expect(menuIsOpen()).toBe(false)
      expect(modalEscape).toHaveBeenCalledTimes(height ? 0 : 1)
    },
  )
})
describe("naming the overlay frames", () => {
  it("names the menu's frame in the language of the settings", async () => {
    document.body.innerHTML = SIGN_IN
    await startContentScript({ config: { language: "zh-CN" } })
    await openMenuOn(input("[name=username]"))
    expect(document.querySelector("iframe")?.title).toBe("Keyward 密码菜单")
  })

  it("names the save prompt's frame", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
    await page.send({ type: "prompt.show", token: "prompt-token" })
    expect(document.querySelector("iframe")?.title).toBe("Keyward save prompt")
  })
})
