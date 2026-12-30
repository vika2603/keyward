// @vitest-environment happy-dom
// @vitest-environment-options {"settings": {"enableIframePageLoading": true, "navigation": {"disableChildFrameNavigation": true}}}
import { describe, expect, it, vi } from "vitest"
import {
  filled,
  focusByUser,
  input,
  login,
  menuIsOpen,
  openMenuOn,
  SIGN_IN,
  setupContentScript,
  TWO_SIGN_INS,
} from "./content-script-fixture"
import { chooseRole, fieldKey } from "./field-roles"
import { credentialsAround } from "./submitted-login"
import { trusted } from "./test-support"

const startContentScript = setupContentScript()

const OTHER_ORIGIN = "https://other.example"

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

describe("filling a login", () => {
  it("does nothing for a frame that is now at another origin, not even close the menu", async () => {
    document.body.innerHTML = TWO_SIGN_INS
    const page = await startContentScript()
    await openMenuOn(input("[name=second-username]"))

    await page.send(login(OTHER_ORIGIN))
    expect(filled()).toEqual({})
    expect(menuIsOpen()).toBe(true)
  })

  it("fills the form whose field has the menu, and closes the menu", async () => {
    document.body.innerHTML = TWO_SIGN_INS
    const page = await startContentScript()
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

    await page.send(login())
    expect(filled()).toEqual({
      "first-username": "user@example.com",
      "first-password": "{{SECRET_xbfqywla}}",
    })
  })

  it("submits the form when the login asks for it", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript()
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
    await openMenuOn(input("[name=username]"))

    expect(await page.send({ type: "fillsPassword" })).toBe(true)
    expect(await page.send({ type: "fieldInfo" })).toMatchObject({
      fillsPassword: true,
      asksForPassword: true,
    })
    expect(menuIsOpen()).toBe(true)
    input("[name=password]").value = "typed-by-the-user"
    expect(await page.send({ type: "fieldInfo" })).toMatchObject({
      fillsPassword: true,
      asksForPassword: false,
    })
  })

  it("says not for the username step of a two-step sign-in", async () => {
    document.body.innerHTML = USERNAME_STEP
    const page = await startContentScript()
    await openMenuOn(input("[name=identifier]"))

    expect(await page.send({ type: "fillsPassword" })).toBe(false)
    expect(await page.send({ type: "fieldInfo" })).toMatchObject({
      fillsPassword: false,
      asksForPassword: false,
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
    await openMenuOn(input("#account_name_text_field"))

    expect(await page.send({ type: "fillsPassword" })).toBe(false)

    // The next step opens the box, and the field counts again.
    layout.mockReturnValue(new DOMRect(10, 10, 200, 32))
    expect(await page.send({ type: "fillsPassword" })).toBe(true)
  })

  it("answers for the form the menu is open on, not for another with a password field", async () => {
    document.body.innerHTML = USERNAME_STEP + SIGN_IN
    const page = await startContentScript()
    await openMenuOn(input("[name=identifier]"))

    expect(await page.send({ type: "fillsPassword" })).toBe(false)
  })
})

describe("filling a one-time code", () => {
  it("does nothing for a frame that is now at another origin", async () => {
    document.body.innerHTML = CODE_BOXES
    const page = await startContentScript({ hasCodes: true })
    await vi.advanceTimersByTimeAsync(0)
    await openMenuOn(input("[name=digit-0]"))

    await page.send({ type: "fillCode", origin: OTHER_ORIGIN, code: "123456" })
    expect(filled()).toEqual({})
    expect(menuIsOpen()).toBe(true)
  })

  it("fills the boxes of the menu's field", async () => {
    document.body.innerHTML = CODE_BOXES
    const page = await startContentScript({ hasCodes: true })
    await vi.advanceTimersByTimeAsync(0)
    await openMenuOn(input("[name=digit-0]"))

    await page.send({
      type: "fillCode",
      origin: location.origin,
      code: "123456",
    })
    expect(Object.values(filled())).toEqual(["1", "2", "3", "4", "5", "6"])
  })

  it("fills the copy a page rendering again puts in the field's place", async () => {
    const form = `<form><input id="otp" autocomplete="one-time-code"></form>`
    document.body.innerHTML = form
    const page = await startContentScript({ hasCodes: true })
    await vi.advanceTimersByTimeAsync(0)
    await openMenuOn(input("#otp"))

    document.body.innerHTML = form
    await vi.advanceTimersByTimeAsync(50)
    expect(menuIsOpen()).toBe(true)
    await page.send({
      type: "fillCode",
      origin: location.origin,
      code: "123456",
      token: "menu-token",
    })
    expect(input("#otp").value).toBe("123456")
  })

  it("closes the menu when its field is gone or another takes its place", async () => {
    document.body.innerHTML = `<form><input id="otp" autocomplete="one-time-code"></form>`
    await startContentScript({ hasCodes: true })
    await vi.advanceTimersByTimeAsync(0)
    await openMenuOn(input("#otp"))

    document.body.innerHTML = `<form><input id="next" autocomplete="one-time-code"></form>`
    await vi.advanceTimersByTimeAsync(50)
    expect(menuIsOpen()).toBe(false)
  })

  describe("chosen in a menu that closed while Touch ID waited", () => {
    const code = {
      type: "fillCode",
      origin: location.origin,
      code: "123456",
      token: "menu-token",
    } as const

    async function openCodeMenu() {
      document.body.innerHTML = `<form><input id="otp" autocomplete="one-time-code"></form><p>Page</p>`
      const page = await startContentScript({ hasCodes: true })
      await vi.advanceTimersByTimeAsync(0)
      await openMenuOn(input("#otp"))
      return page
    }
    const pressPage = () =>
      document
        .querySelector("p")
        ?.dispatchEvent(new Event("pointerdown", { bubbles: true }))

    it("fills when only the focus or a press went elsewhere", async () => {
      const page = await openCodeMenu()
      pressPage()
      expect(menuIsOpen()).toBe(false)
      await page.send(code)
      expect(input("#otp").value).toBe("123456")
    })

    it("fills nothing once the user closed the menu with Escape", async () => {
      const page = await openCodeMenu()
      input("#otp").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      )
      expect(menuIsOpen()).toBe(false)
      await page.send(code)
      expect(input("#otp").value).toBe("")
      expect(document.querySelector("keyward-hint")).toBeNull()
    })

    it("fills its own field alone after the user moved on to another", async () => {
      document.body.innerHTML = `
        <form><input id="otp" autocomplete="one-time-code"></form>
        <form><input id="backup" autocomplete="one-time-code" value="777"></form>`
      const page = await startContentScript({ hasCodes: true })
      await vi.advanceTimersByTimeAsync(0)
      await openMenuOn(input("#otp"))
      input("#backup").dispatchEvent(
        new Event("pointerdown", { bubbles: true }),
      )
      input("#backup").focus()
      expect(menuIsOpen()).toBe(false)
      await page.send(code)
      expect(input("#otp").value).toBe("123456")
      expect(input("#backup").value).toBe("777")
    })

    it("keeps what the user typed since", async () => {
      const page = await openCodeMenu()
      pressPage()
      input("#otp").value = "654321"
      await page.send(code)
      expect(input("#otp").value).toBe("654321")
    })
  })

  it("says so when the code field cannot take the code", async () => {
    document.body.innerHTML = `<form><input id="otp" autocomplete="one-time-code"></form>`
    const page = await startContentScript({ hasCodes: true })
    await vi.advanceTimersByTimeAsync(0)
    await openMenuOn(input("#otp"))
    input("#otp").disabled = true
    await page.send({
      type: "fillCode",
      origin: location.origin,
      code: "123456",
      token: "menu-token",
    })
    expect(input("#otp").value).toBe("")
    expect(document.querySelector("keyward-hint")?.textContent).toContain(
      "Couldn’t fill",
    )
  })

  it("does not fill a field that does not take a code", async () => {
    document.body.innerHTML = SIGN_IN
    const page = await startContentScript({ hasCodes: true })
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
    await openMenuOn(input("[name=password]"))

    expect(await page.send(generated(OTHER_ORIGIN))).toBe(false)
    expect(filled()).toEqual({})
    expect(menuIsOpen()).toBe(true)
  })

  it("only accepts an alias for the original, unchanged email field", async () => {
    document.body.innerHTML = SIGN_UP
    const page = await startContentScript()
    const email = input("[name=email]")
    await openMenuOn(email)
    const check = {
      type: "fillRegistrationField",
      field: "email",
      token: "menu-token",
      origin: location.origin,
    } as const
    expect(await page.send(check)).toBe(true)
    const fill = { ...check, value: "alias@example.test" }
    expect(await page.send({ ...fill, token: "other" })).toBe(false)
    expect(await page.send({ ...fill, origin: OTHER_ORIGIN })).toBe(false)
    expect(await page.send({ ...fill, field: "username" })).toBe(false)
    email.value = "mine@example.test"
    expect(await page.send(fill)).toBe(false)
    expect(filled()).toEqual({ email: "mine@example.test" })
  })

  it("fills the menu's field and its confirmation", async () => {
    document.body.innerHTML = SIGN_UP
    const page = await startContentScript()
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
    input("[name=password]").focus()

    expect(await page.send(generated())).toBe(true)
    expect(filled()).toEqual({ password: "{{SECRET_0rjx6wrn}}" })
  })

  it("passes from a focused email field to its form's new password fields", async () => {
    document.body.innerHTML = SIGN_UP
    const page = await startContentScript({ config: { menuTrigger: "click" } })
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

    expect(await page.send(generated())).toBe(false)
    expect(filled()).toEqual({})
  })
})

describe("native field actions", () => {
  it("keeps an ignored API key out of the menu, fill and save after the form is rebuilt", async () => {
    const form = (id: string) =>
      `<form><input name="username"><input type="password" id="${id}" placeholder="API key"></form>`
    document.body.innerHTML = form("input-34")
    const key = chooseRole(input("[type=password]"), "unknown")
    if (typeof key !== "string") throw new Error("Expected a saved correction")
    document.body.innerHTML = form("input-59")
    const page = await startContentScript({
      config: { fieldRoles: [{ key, role: "unknown" }] },
    })
    const token = input("[type=password]")
    token.value = "keep-this-value"
    focusByUser(token)
    await vi.advanceTimersByTimeAsync(50)
    expect(menuIsOpen()).toBe(false)
    expect(
      page.requests.some((request) => request.type === "content.openMenu"),
    ).toBe(false)
    await page.send({
      type: "fill",
      origin: location.origin,
      username: "alice",
      password: "new",
      fields: [{ name: "id=input-59", text: "custom" }],
      autoSubmit: false,
    })
    expect(token.value).toBe("keep-this-value")
    expect(credentialsAround(token)?.password ?? "").toBe("")
  })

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
    const tenant = input("#org-tenant")
    tenant.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }))
    expect(await page.send({ type: "elementIdentifier" })).toBe("org-tenant")
  })
})

it("reports only the fill outcome when requested and keeps boolean replies for older callers", async () => {
  document.body.innerHTML = SIGN_IN
  const page = await startContentScript()
  expect(await page.send(login(OTHER_ORIGIN))).toBe(false)
  expect(await page.send({ ...login(OTHER_ORIGIN), diagnose: true })).toEqual({
    filled: false,
    fillOutcome: "originChanged",
  })
  expect(
    await page.send({
      ...login(),
      diagnose: true,
      password: "",
      autoSubmit: true,
    }),
  ).toEqual({ filled: true, fillOutcome: "missingPassword" })
  expect(await page.send({ ...login(), diagnose: true })).toEqual({
    filled: true,
  })
  expect(await page.send(login())).toBe(true)
})
