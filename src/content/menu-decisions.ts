import type { BackgroundApi } from "@/background/api"
import type { PasskeyGetRequest } from "@/lib/passkeys/types"
import type { FieldRules } from "@/lib/password-rules"
import type { MenuTrigger } from "@/lib/setting-values"

type MenuRequest = BackgroundApi["content.openMenu"]["payload"]

/** What the field tracker knows of a field whose menu opens. */
export interface FieldRoles {
  isCode: boolean
  isLogin: boolean
  isNewPassword: boolean
}

/** The page's passkey sign-in request held for the menu, if the page waits for one. */
export interface PasskeyWait {
  waiting: boolean
  request: PasskeyGetRequest | null
}

/**
 * What a field asks the background for as its menu opens: a code or a login menu, the rules a
 * new password keeps to for a field that takes one, and the waiting passkey request for a login
 * field only. `newPasswordRules` reads the page, so it runs only for a new-password field.
 */
export function menuRequestOf(
  roles: FieldRoles,
  passkey: PasskeyWait,
  newPasswordRules: () => FieldRules,
): MenuRequest {
  const offersPasskey = passkey.waiting && roles.isLogin
  return {
    kind: roles.isCode ? "code" : "login",
    newPassword: roles.isNewPassword,
    passkey: offersPasskey,
    passkeyRequest: offersPasskey ? passkey.request : null,
    fieldRules: roles.isNewPassword ? newPasswordRules() : undefined,
  }
}

/** A field the menu may open for without a click on its icon. */
export interface OpeningField {
  /** Keyward is on for the page. */
  active: boolean
  menuTrigger: MenuTrigger
  /** A fill is moving through the page's fields. */
  filling: boolean
  /** The field tracker tracks the field. */
  tracked: boolean
  /** A menu is open, or opening, for the field. */
  menuOpen: boolean
}

/**
 * Whether the menu opens for a field by itself, as on the focus, rather than from a click on the
 * field's icon: the settings ask for it, no fill is moving through the fields, and the tracked
 * field has no menu open or opening yet.
 */
export function opensMenuByItself(field: OpeningField): boolean {
  return (
    field.active &&
    field.menuTrigger === "focus" &&
    !field.filling &&
    field.tracked &&
    !field.menuOpen
  )
}

/** What input into a field does to the in-page menu. */
export type InputEffect = "filter" | "openFiltered" | "open" | "close" | "none"

/** A field as input into it finds it. */
export interface InputField {
  /** The user typed, rather than a script setting the value. */
  trusted: boolean
  /** What is typed there names a login, as in a login's username field. */
  filtersByTyping: boolean
  menuOpen: boolean
  hasValue: boolean
  /** The menu may open without a click on the field's icon, as the settings allow. */
  opensByItself: boolean
}

/**
 * Typing a login's username filters its open menu, or opens the menu filtered. Any other input
 * closes the menu once the field holds text, and opens it again when the field is emptied.
 */
export function inputEffect(field: InputField): InputEffect {
  if (field.trusted && field.filtersByTyping) {
    if (field.menuOpen) return "filter"
    return field.opensByItself ? "openFiltered" : "none"
  }
  if (field.menuOpen && field.hasValue) return "close"
  if (!field.hasValue && field.opensByItself) return "open"
  return "none"
}

/** A key pressed in a field, as far as opening the menu from the keyboard goes. */
export type FieldKey = Pick<
  KeyboardEvent,
  | "key"
  | "isTrusted"
  | "isComposing"
  | "altKey"
  | "ctrlKey"
  | "metaKey"
  | "shiftKey"
>

/** A field a key is pressed in. */
export interface KeyedField {
  /** Keyward offers logins in the field: it tracks the field, is on for the page and is not filling. */
  offersLogins: boolean
  /** A menu is open, or opening, for the field. */
  menuOpen: boolean
  menuTrigger: MenuTrigger
  /** The page runs a suggestion list of its own on the field, which its arrow keys move through. */
  ownSuggestions: boolean
}

/**
 * Whether a key opens the field's menu: ArrowDown, alone or with Alt, as it opens a list box. It
 * does with every trigger but off, so that the keyboard opens the menu where only a click on the
 * field's icon would, and after Escape closed it.
 */
export function opensMenuOnKey(key: FieldKey, field: KeyedField): boolean {
  const otherModifier = key.ctrlKey || key.metaKey || key.shiftKey
  if (key.key !== "ArrowDown" || otherModifier) return false
  if (!key.isTrusted || key.isComposing) return false
  return (
    field.offersLogins &&
    !field.menuOpen &&
    field.menuTrigger !== "off" &&
    !field.ownSuggestions
  )
}

/**
 * Whether the page runs a suggestion list of its own on a field, as a combobox, an autocomplete or
 * an input with a `datalist` does.
 */
export function runsOwnSuggestions(
  field: Pick<Element, "getAttribute" | "hasAttribute">,
): boolean {
  const roles = field.getAttribute("role")?.trim().split(/\s+/) ?? []
  const autocomplete = field.getAttribute("aria-autocomplete")
  const announcesAutocomplete = autocomplete !== null && autocomplete !== "none"
  return (
    roles.includes("combobox") ||
    announcesAutocomplete ||
    field.hasAttribute("list") ||
    field.hasAttribute("aria-expanded")
  )
}
