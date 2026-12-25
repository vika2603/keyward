import type { FieldChoice, FieldRule } from "@/lib/field-roles"
import type { Language } from "@/lib/i18n/language"
import type { HintPosition, LoginMethod, MethodHint } from "@/lib/login-method"
import type {
  PasskeyBridgeOutcome,
  PasskeyCreateRequest,
  PasskeyGetRequest,
  SerializedGetResult,
} from "@/lib/passkeys/types"
import type { FieldRules } from "@/lib/password-rules"
import type { FillField } from "@/lib/providers/types"
import type { MenuTrigger } from "@/lib/settings"

/** What a field takes: a login, or a one-time code from an authenticator. */
export type FieldKind = "login" | "code"

export interface ContentConfig {
  loginHintPosition?: HintPosition
  loginHint?: MethodHint
  fieldRoles?: FieldRule[]
  disableFieldFixes?: boolean
  active: boolean
  /** Whether a vault can take an authenticator key, so QR codes under the pointer are read. */
  scanCodes: boolean
  menuTrigger: MenuTrigger
  /**
   * Whether the frame keeps a page's passkey request for the menu while it has login fields.
   */
  takeOverPasskeys: boolean
  /**
   * Whether a vault for the site keeps passkeys, as Bitwarden accounts do, and passkey interception
   * is enabled. When false (e.g. pure Apple Passwords users), modal passkey create/get pass
   * straight through.
   */
  bitwardenPasskeys: boolean
  theme: "system" | "light" | "dark"
  language: Language
}

/** Messages the background sends to content scripts in a given frame. */
export type ContentMessage =
  /** Fetch this frame's new configuration without sharing the changed storage values. */
  | { type: "config.changed" }
  | {
      type: "fill"
      origin: string
      username: string
      password: string
      /** Custom fields for the page fields of the same name. */
      fields: FillField[]
      autoSubmit: boolean
    }
  /**
   * Whether a `fill` sent now would have a password field to fill, answered with a boolean. The
   * form of the first step of a two-step sign-in has none, and no password is read for it.
   */
  | { type: "fillsPassword" }
  | { type: "fillCode"; origin: string; code: string; token?: string }
  /** With no value, only check that the original field can still receive an alias. */
  | {
      type: "fillRegistrationField"
      origin: string
      token: string
      field: "username" | "email"
      value?: string
    }
  | { type: "fillNew"; origin: string; password: string; token?: string }
  /** What the fields `fillNew` would fill set for a password, answered with `FieldRules` or null. */
  | { type: "newPasswordRules" }
  /** Identifier (`id`, `name`, label, etc.) of the right-clicked or focused editable control. */
  | { type: "elementIdentifier" }
  | {
      type: "setFieldRole"
      role: FieldChoice
      origin: string
    }
  | { type: "fieldRoleSaved"; origin: string; role: FieldChoice }
  | { type: "inspectField"; origin: string }
  | {
      type: "fillField"
      origin: string
      token: string
      kind: "username" | "password" | "code"
      value: string
    }
  | { type: "cycleHint"; origin: string; index: number; total: number }
  | { type: "usePasskey" }
  | { type: "resolvePasskey"; credential: SerializedGetResult }
  | { type: "menu.resize"; token: string; height: number }
  | { type: "menu.close"; token: string; focusField?: boolean }
  | { type: "menu.focusField"; token: string }
  | { type: "prompt.show"; token: string }
  | { type: "prompt.resize"; height: number }
  | { type: "prompt.close" }
  | { type: "prompt.focus" }
  | { type: "fieldInfo" }

export interface FieldInfo {
  /** Absent on tabs that still run an older content script. */
  fillsPassword?: boolean
  /** Whether that password field is empty; absent as `fillsPassword` is. */
  asksForPassword?: boolean
  hasField: boolean
  focused: boolean
}

export type ContentApi = {
  "content.loginChoice": { payload: { method: LoginMethod }; result: null }
  "content.init": { payload: null; result: ContentConfig }
  /** What is under the pointer: a link's URI or a picture as a PNG; empty when it is neither. */
  "content.codeCandidate": {
    payload: { uri?: string; image?: string }
    result: boolean
  }
  "content.openMenu": {
    /**
     * `newPassword` for a field that takes a new password, which gets a generated one offered
     * within `fieldRules`; `passkey` when the page waits for a passkey sign-in.
     */
    payload: {
      kind: FieldKind
      newPassword?: boolean
      signupField?: "email" | "username"
      fieldRules?: FieldRules
      passkey?: boolean
      passkeyRequest?: PasskeyGetRequest | null
    }
    result: { token: string }
  }
  "content.passkeyGet": {
    payload: { requestId: string; request: PasskeyGetRequest }
    result: PasskeyBridgeOutcome
  }
  "content.passkeyCreate": {
    payload: { requestId: string; request: PasskeyCreateRequest }
    result: PasskeyBridgeOutcome
  }
  "content.passkeyCancel": {
    payload: { requestId: string }
    result: null
  }
  /** Whether a ready vault has one-time codes for the frame, asked once the frame has a code field. */
  "content.hasCodes": { payload: null; result: boolean }
  "content.closeMenu": { payload: { token: string }; result: null }
  /** The user acts on a page with a login form, so a submission may follow. */
  "content.expectSubmission": { payload: null; result: null }
  "content.submitted": {
    /**
     * `newPassword` when the password was typed into a field for a new one; `currentPassword`
     * when a change-password form also carries the old password; `usernameOnPage` the account
     * the page names without a field for it, for when `username` is empty.
     */
    payload: {
      username: string
      password: string
      newPassword?: boolean
      currentPassword?: string
      usernameOnPage?: string
    }
    result: null
  }
  "content.ready": { payload: null; result: null }
}
