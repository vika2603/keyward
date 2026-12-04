import type { BackgroundApi } from "@/background/api"
import type { PasskeyGetRequest } from "@/lib/passkeys/types"
import type { FieldRules } from "@/lib/password-rules"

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
