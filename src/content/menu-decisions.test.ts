import { describe, expect, it, vi } from "vitest"
import type { PasskeyGetRequest } from "@/lib/passkeys/types"
import {
  type FieldKey,
  type InputField,
  inputEffect,
  type KeyedField,
  menuRequestOf,
  type OpeningField,
  opensMenuByItself,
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

describe("opening the menu without a click on the icon", () => {
  const FOCUSED: OpeningField = {
    active: true,
    menuTrigger: "focus",
    filling: false,
    tracked: true,
    menuOpen: false,
  }

  it("opens for a tracked field when the menu opens on the focus", () => {
    expect(opensMenuByItself(FOCUSED)).toBe(true)
  })

  it("leaves the menu to the icon with another trigger", () => {
    expect(opensMenuByItself({ ...FOCUSED, menuTrigger: "click" })).toBe(false)
    expect(opensMenuByItself({ ...FOCUSED, menuTrigger: "off" })).toBe(false)
  })

  it.each([
    ["Keyward is off for the page", { active: false }],
    ["a fill moves through the fields", { filling: true }],
    ["the field is not tracked", { tracked: false }],
    ["the menu is open or opening for the field", { menuOpen: true }],
  ])("does not open while %s", (_case, change: Partial<OpeningField>) => {
    expect(opensMenuByItself({ ...FOCUSED, ...change })).toBe(false)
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
