import type { ProtocolDetails } from "@/lib/activity-details"
import type { FieldChoice, FieldRule } from "@/lib/field-roles"
import { isRecord } from "@/lib/guards"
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
import type { PanelState } from "@/lib/side-panel"

/** What a field takes: a login, or a one-time code from an authenticator. */
export type FieldKind = "login" | "code"

export interface ContentConfig {
  panelButton?: PanelState & { offset: number }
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

type InspectedField = {
  token: string
  kind: "username" | "password" | "code"
}

type Command<Result, Fields = unknown> = {
  fields: Fields
  result: Result
}

export type FillFeedback = { fillOutcome?: ProtocolDetails["fillOutcome"] }

type Notice<Fields = unknown> = Command<undefined, Fields>

/** Background → frame. Fields stay alongside `type` on the wire. */
type ContentProtocol = {
  /** Fetch this frame's new configuration without sharing the changed storage values. */
  "config.changed": Notice
  "panel.changed": Notice<PanelState>
  fill: Command<
    boolean | ({ filled: boolean } & FillFeedback),
    {
      diagnose?: true
      origin: string
      username: string
      password: string
      /** Custom fields for the page fields of the same name. */
      fields: FillField[]
      autoSubmit: boolean
    }
  >
  /** The first step of a two-step sign-in has no password field, so no password is read for it. */
  fillsPassword: Command<boolean>
  fillCode: Notice<{ origin: string; code: string; token?: string }>
  /** With no value, only check that the original field can still receive an alias. */
  fillRegistrationField: Command<
    boolean,
    {
      origin: string
      token: string
      field: "username" | "email"
      value?: string
    }
  >
  fillNew: Command<
    boolean,
    { origin: string; password: string; token?: string }
  >
  /** What the fields `fillNew` would fill set for a password. */
  newPasswordRules: Command<FieldRules | null>
  /** Identifier of the right-clicked or focused editable control. */
  elementIdentifier: Command<string | null>
  setFieldRole: Command<
    string | false | null,
    { origin: string; role: FieldChoice }
  >
  fieldRoleSaved: Command<boolean, { origin: string; role: FieldChoice }>
  inspectField: Command<InspectedField | false, { origin: string }>
  fillField: Command<
    boolean,
    InspectedField & { origin: string; value: string }
  >
  cycleHint: Command<boolean, { origin: string; index: number; total: number }>
  usePasskey: Notice
  resolvePasskey: Notice<{ credential: SerializedGetResult }>
  "menu.resize": Notice<{ token: string; height: number }>
  "menu.close": Notice<{ token: string; focusField?: boolean }>
  "menu.focusField": Notice<{ token: string }>
  "prompt.show": Notice<{ token: string }>
  "prompt.resize": Notice<{ height: number }>
  "prompt.close": Notice
  "prompt.focus": Notice
  fieldInfo: Command<FieldInfo>
}

export type ContentMethod = keyof ContentProtocol

export type ContentMessage<K extends ContentMethod = ContentMethod> = {
  [P in K]: { type: P } & ContentProtocol[P]["fields"]
}[K]

export type ContentResult<K extends ContentMethod> =
  ContentProtocol[K]["result"]

/** Notices and commands unknown to an older content script both receive null. */
export type ContentReply<K extends ContentMethod> = NonNullable<
  ContentResult<K>
> | null

export type ContentHandlers = {
  [K in ContentMethod]: (message: ContentMessage<K>) => ContentResult<K>
}

export const CONTENT_MESSAGE = "keywardContent"

export function contentEnvelope<K extends ContentMethod>(
  message: ContentMessage<K>,
) {
  return { [CONTENT_MESSAGE]: 1, ...message } as const
}

type ContentEnvelope = Record<string, unknown> & { [CONTENT_MESSAGE]: 1 }

export function isContentMessage(message: unknown): message is ContentEnvelope {
  return isRecord(message) && message[CONTENT_MESSAGE] === 1
}

/** Only called for messages from our background. A newer sender may use an unknown command. */
export function handleContentMessage(
  handlers: ContentHandlers,
  message: ContentEnvelope,
) {
  if (
    typeof message.type !== "string" ||
    !Object.hasOwn(handlers, message.type)
  )
    return null
  function dispatch<K extends ContentMethod>(command: ContentMessage<K>) {
    return handlers[command.type](command) ?? null
  }
  return dispatch(message as ContentEnvelope & ContentMessage)
}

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
  "content.setSidePanel": { payload: { expanded: boolean }; result: null }
  "content.movePanelButton": { payload: { offset: number }; result: null }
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
