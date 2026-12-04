import { describe, expect, it, vi } from "vitest"
import type { PasskeyGetRequest } from "@/lib/passkeys/types"
import {
  type FieldKey,
  type InputField,
  inputEffect,
  type KeyedField,
  menuRequestOf,
  opensMenuOnKey,
  runsOwnSuggestions,
} from "./menu-decisions"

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

describe("a key pressed in a field", () => {
  const ARROW_DOWN: FieldKey = {
    key: "ArrowDown",
    isTrusted: true,
    isComposing: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
  }
  const CLOSED: KeyedField = {
    offersLogins: true,
    menuOpen: false,
    menuTrigger: "click",
    ownSuggestions: false,
  }

  it("opens the menu on ArrowDown, alone or with Alt, whatever the trigger but off", () => {
    expect(opensMenuOnKey(ARROW_DOWN, CLOSED)).toBe(true)
    expect(opensMenuOnKey({ ...ARROW_DOWN, altKey: true }, CLOSED)).toBe(true)
    expect(
      opensMenuOnKey(ARROW_DOWN, { ...CLOSED, menuTrigger: "focus" }),
    ).toBe(true)
    expect(opensMenuOnKey(ARROW_DOWN, { ...CLOSED, menuTrigger: "off" })).toBe(
      false,
    )
  })

  it("leaves other keys, other modifiers, scripts and input methods alone", () => {
    expect(opensMenuOnKey({ ...ARROW_DOWN, key: "ArrowUp" }, CLOSED)).toBe(
      false,
    )
    expect(opensMenuOnKey({ ...ARROW_DOWN, shiftKey: true }, CLOSED)).toBe(
      false,
    )
    expect(opensMenuOnKey({ ...ARROW_DOWN, metaKey: true }, CLOSED)).toBe(false)
    expect(opensMenuOnKey({ ...ARROW_DOWN, isTrusted: false }, CLOSED)).toBe(
      false,
    )
    expect(opensMenuOnKey({ ...ARROW_DOWN, isComposing: true }, CLOSED)).toBe(
      false,
    )
  })

  it("opens nothing where the menu is open, Keyward offers no logins or the page suggests", () => {
    expect(opensMenuOnKey(ARROW_DOWN, { ...CLOSED, menuOpen: true })).toBe(
      false,
    )
    expect(opensMenuOnKey(ARROW_DOWN, { ...CLOSED, offersLogins: false })).toBe(
      false,
    )
    expect(
      opensMenuOnKey(ARROW_DOWN, { ...CLOSED, ownSuggestions: true }),
    ).toBe(false)
  })
})

describe("a page's own suggestions on a field", () => {
  const fieldWith = (attributes: Record<string, string>) => ({
    getAttribute: (name: string) => attributes[name] ?? null,
    hasAttribute: (name: string) => name in attributes,
  })

  it("runs on a combobox, an autocomplete, a datalist or an expandable field", () => {
    expect(runsOwnSuggestions(fieldWith({ role: "combobox" }))).toBe(true)
    expect(runsOwnSuggestions(fieldWith({ "aria-autocomplete": "list" }))).toBe(
      true,
    )
    expect(runsOwnSuggestions(fieldWith({ list: "emails" }))).toBe(true)
    expect(runsOwnSuggestions(fieldWith({ "aria-expanded": "false" }))).toBe(
      true,
    )
  })

  it("does not run on a plain field or one that turns autocomplete off", () => {
    expect(runsOwnSuggestions(fieldWith({ type: "email" }))).toBe(false)
    expect(runsOwnSuggestions(fieldWith({ "aria-autocomplete": "none" }))).toBe(
      false,
    )
    expect(runsOwnSuggestions(fieldWith({ autocomplete: "off" }))).toBe(false)
  })
})
