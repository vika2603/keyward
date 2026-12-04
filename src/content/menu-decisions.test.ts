import { describe, expect, it, vi } from "vitest"
import type { PasskeyGetRequest } from "@/lib/passkeys/types"
import { type InputField, inputEffect, menuRequestOf } from "./menu-decisions"

const REQUEST: PasskeyGetRequest = {
  challenge: "challenge",
  rpId: "example.com",
  allowCredentials: [],
  origin: "https://example.com",
  crossOrigin: false,
}
const NO_RULES = { rules: null, minLength: null, maxLength: null }
const WAITING = { waiting: true, request: REQUEST }
const LOGIN = { isCode: false, isLogin: true, isNewPassword: false }

describe("the menu a field asks for", () => {
  it("offers a waiting passkey request in a login field's menu", () => {
    const rules = vi.fn(() => NO_RULES)
    expect(menuRequestOf(LOGIN, WAITING, rules)).toEqual({
      kind: "login",
      newPassword: false,
      passkey: true,
      passkeyRequest: REQUEST,
      fieldRules: undefined,
    })
    expect(rules).not.toHaveBeenCalled()
  })

  it("leaves the passkey out of a code field's menu", () => {
    const code = { isCode: true, isLogin: false, isNewPassword: false }
    expect(menuRequestOf(code, WAITING, () => NO_RULES)).toMatchObject({
      kind: "code",
      passkey: false,
      passkeyRequest: null,
    })
  })

  it("reads the page's password rules for a field that takes a new password", () => {
    const newPassword = { isCode: false, isLogin: false, isNewPassword: true }
    const rules = { rules: "minlength: 12;", minLength: 12, maxLength: null }
    expect(
      menuRequestOf(
        newPassword,
        { waiting: false, request: null },
        () => rules,
      ),
    ).toMatchObject({ kind: "login", newPassword: true, fieldRules: rules })
  })
})

describe("input into a field", () => {
  const typed = (change: Partial<InputField>): InputField => ({
    trusted: true,
    filtersByTyping: true,
    menuOpen: false,
    hasValue: true,
    opensByItself: true,
    ...change,
  })

  it("filters an open menu by what the user types as a username", () => {
    expect(inputEffect(typed({ menuOpen: true }))).toBe("filter")
    expect(inputEffect(typed({}))).toBe("openFiltered")
    expect(inputEffect(typed({ opensByItself: false }))).toBe("none")
  })

  it("closes the menu for text that names no login, as in a password field", () => {
    const password = typed({ filtersByTyping: false, menuOpen: true })
    expect(inputEffect(password)).toBe("close")
    expect(inputEffect({ ...password, menuOpen: false })).toBe("none")
  })

  it("treats a script's input into a username field as text that names no login", () => {
    const scripted = typed({ trusted: false, menuOpen: true })
    expect(inputEffect(scripted)).toBe("close")
  })

  it("opens the menu again once the field is emptied", () => {
    const emptied = typed({ filtersByTyping: false, hasValue: false })
    expect(inputEffect(emptied)).toBe("open")
    expect(inputEffect({ ...emptied, opensByItself: false })).toBe("none")
  })
})
