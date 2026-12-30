import { BITWARDEN_ROUTES } from "./activity-http"
import { isRecord } from "./guards"
import { isWebUrl } from "./site"

/** Only these protocol literals may cross into logs. Unknown keys and arbitrary strings stay out. */
const literals = {
  kind: [
    "state",
    "refresh",
    "startPairing",
    "submitCode",
    "cancelPairing",
    "lock",
    "rawQuery",
    "rawPlain",
    "rawPost",
    "login",
    "code",
    "username",
    "password",
    "apple",
    "bitwarden",
  ],
  phase: [
    "disabled",
    "unavailable",
    "connecting",
    "unpaired",
    "awaitingCode",
    "paired",
  ],
  problem: ["notSetUp", "otherExtension", "helperStopped"],
  replyMatch: ["tag", "oldest", "fallback"],
  matchRule: ["domain", "host", "prefix", "exact", "regex", "never"],
  fillOutcome: [
    "inactive",
    "originChanged",
    "sandboxed",
    "noAnchor",
    "noTargets",
    "blocked",
    "noValue",
    "passwordUnavailable",
    "emptyFields",
    "missingPassword",
    "submitAttempted",
  ],
  part: ["initial", "accounts", "suggestion"],
  view: [
    "main",
    "generator",
    "connect",
    "httpAuth",
    "passkey",
    "codeSetup",
    "add",
    "detail",
    "edit",
    "editCredentials",
  ],
  mode: ["save", "update", "locked"],
  menuTrigger: ["click", "focus", "off"],
  signupField: ["email", "username"],
  responseType: ["object", "string", "number", "null", "undefined"],
  target: ["frame", "document", "allFrames"],
  comparison: ["same", "different", "missing"],
  availability: ["ready", "locked", "off"],
  passkeyOutcome: ["created", "asserted", "fallback", "cancel", "error"],
  route: BITWARDEN_ROUTES,
} as const

const masked = {
  username: "[USERNAME]",
  origin: "[REDACTED]",
  email: "[USERNAME]",
  usernameOnPage: "[USERNAME]",
  password: "[PASSWORD]",
  currentPassword: "[PASSWORD]",
  USR: "[USERNAME]",
  NUSR: "[USERNAME]",
  PWD: "[PASSWORD]",
  NPWD: "[PASSWORD]",
  code: "[REDACTED]",
  token: "[REDACTED]",
  key: "[REDACTED]",
  text: "[REDACTED]",
  vaultId: "[REDACTED]",
  accountId: "[REDACTED]",
  loginId: "[REDACTED]",
  itemId: "[REDACTED]",
  noteId: "[REDACTED]",
  requestId: "[REDACTED]",
  query: "[REDACTED]",
  scope: "[REDACTED]",
  server: "[REDACTED]",
  URL: "[REDACTED]",
  NURL: "[REDACTED]",
  url: "[REDACTED]",
} as const

const flags = [
  "active",
  "fresh",
  "focusSearch",
  "fromMenu",
  "restart",
  "reached",
  "editable",
  "hasCode",
  "hasPasskey",
  "favorite",
  "secretsWithheld",
  "enabled",
  "autoSubmit",
  "scanCodes",
  "disableFieldFixes",
  "takeOverPasskeys",
  "bitwardenPasskeys",
  "newPassword",
  "passkey",
  "pendingAccounts",
  "confirmInsecure",
  "pinned",
  "secret",
  "hasField",
  "focused",
  "fillsPassword",
  "asksForPassword",
  "focusField",
  "hasMenuToken",
  "dismissed",
  "pageOnly",
  "statusOnly",
  "withoutCodes",
  "passive",
] as const

export type ProtocolDetails = {
  [K in keyof typeof literals]?: (typeof literals)[K][number]
} & Partial<Record<keyof typeof masked, string>> &
  Partial<Record<(typeof flags)[number], boolean>>

function hasMenuToken(value: unknown) {
  return typeof value === "string" && value.length > 0
}

/** Fields that identify a login locally. The share projection always replaces these values. */
const localLabels = [
  "username",
  "email",
  "usernameOnPage",
  "USR",
  "NUSR",
  "vaultId",
  "accountId",
  "loginId",
  "itemId",
  "noteId",
  "requestId",
  "scope",
] as const

// Reconstruct from parsed components. Truncating the original input could retain userinfo.
function webAddress(value: unknown) {
  if (value instanceof URL)
    return value.protocol === "https:" || value.protocol === "http:"
      ? value
      : null
  return typeof value === "string" && isWebUrl(value) ? URL.parse(value) : null
}

/** Apple also accepts bare hosts and hosts with a port. Do not invent a scheme in the log. */
function appleAddress(value: unknown) {
  if (typeof value !== "string") return undefined
  if (value === "") return ""
  const absolute = webAddress(value)
  if (absolute) return (absolute.origin + absolute.pathname).slice(0, 4096)
  const [address] = value.split(/[?#]/, 1)
  if (
    !address ||
    address.includes("://") ||
    address.startsWith("/") ||
    /[\\\s@]/.test(address)
  )
    return undefined
  // A bare host has no implicit port. Avoid losing an explicit :443 during parsing.
  const scheme = /^[^/]+:443(?:[/]|$)/.test(address) ? "http" : "https"
  const parsed = URL.parse(`${scheme}://${address}`)
  if (
    !parsed ||
    !(
      parsed.hostname.includes(".") ||
      parsed.hostname === "localhost" ||
      parsed.hostname.startsWith("[")
    )
  )
    return undefined
  const path = address.includes("/") ? parsed.pathname : ""
  return (parsed.host + path).slice(0, 4096)
}

/** Keep the same projection for runtime messages and page deliveries. */
export class ActivityDetails {
  constructor(private readonly local: boolean) {}

  page(value: unknown) {
    if (!this.local) return undefined
    const page = webAddress(value)
    if (!page) return undefined
    return {
      host: page.hostname,
      url: (page.origin + page.pathname).slice(0, 4096),
    }
  }

  host(value: unknown) {
    if (!this.local || typeof value !== "string" || /[\\\s/?#@]/.test(value))
      return undefined
    return URL.parse(`https://${value}`)?.hostname.slice(0, 255)
  }

  project(input: unknown): ProtocolDetails {
    const output: Record<string, string | boolean> = {}
    if (!isRecord(input)) return output
    for (const key of flags) {
      if (typeof input[key] === "boolean") output[key] = input[key]
    }
    for (const [key, choices] of Object.entries(literals)) {
      const value = choices.find((choice) => choice === input[key])
      if (value !== undefined) output[key] = value
    }
    for (const [key, replacement] of Object.entries(masked)) {
      if (Object.hasOwn(input, key)) output[key] = replacement
    }
    return output
  }

  parameters(operation: string, payload: unknown) {
    if (operation === "content.closeMenu")
      return { hasMenuToken: isRecord(payload) && hasMenuToken(payload.token) }
    const menu = operation.startsWith("menu.")
    if (!isRecord(payload)) return menu ? { hasMenuToken: false } : {}
    if (operation === "content.openMenu")
      return this.project({
        kind: payload.kind,
        newPassword: payload.newPassword,
        signupField: payload.signupField,
        passkey: payload.passkey,
      })
    const details = this.project(payload)
    if (this.local) {
      this.addLabels(details, payload)
      if (operation === "popup.search" && typeof payload.query === "string") {
        const query = payload.query.trim()
        const address = webAddress(query)
        if (address)
          details.query = (address.origin + address.pathname).slice(0, 512)
        else if (!query.includes("://"))
          details.query = (appleAddress(query) ?? query).slice(0, 512)
      }
      const origin = webAddress(payload.origin)
      if (origin) details.origin = origin.origin
      if (
        operation === "fillField" &&
        payload.kind === "username" &&
        typeof payload.value === "string"
      )
        details.username = payload.value.slice(0, 256)
      if (operation === "fillField" && payload.kind === "password")
        details.password = masked.password
    }
    if (menu) {
      // Keep the other projected fields but never journal the menu session credential.
      const { token: _token, ...fields } = details
      return { ...fields, hasMenuToken: hasMenuToken(payload.token) }
    }
    if (operation === "options.appleProtocol") {
      if (this.local && Object.hasOwn(payload, "url"))
        details.url = appleAddress(payload.url) ?? masked.url
      const body = isRecord(payload.body) ? payload.body : payload.message
      if (isRecord(body)) {
        for (const key of [
          "USR",
          "NUSR",
          "PWD",
          "NPWD",
          "username",
          "password",
          "code",
          "token",
        ] as const)
          if (Object.hasOwn(body, key)) details[key] = masked[key]
        for (const key of ["URL", "NURL"] as const)
          if (Object.hasOwn(body, key))
            details[key] = this.local
              ? (appleAddress(body[key]) ?? masked[key])
              : masked[key]
        if (this.local) this.addLabels(details, body)
      }
      return {
        ...details,
        hasBody: isRecord(payload.body),
        ...(isRecord(body) && { fieldCount: Object.keys(body).length }),
        ...(Number.isSafeInteger(payload.cmd) &&
          typeof payload.cmd === "number" && { cmd: payload.cmd }),
        ...(Number.isSafeInteger(payload.replyCmd) &&
          typeof payload.replyCmd === "number" && {
            replyCmd: payload.replyCmd,
          }),
      }
    }
    return details
  }

  private addLabels(details: ProtocolDetails, input: Record<string, unknown>) {
    for (const key of localLabels) {
      const value = input[key]
      if (typeof value === "string") details[key] = value.slice(0, 256)
    }
  }

  reply(
    operation: string,
    value: unknown,
  ): ProtocolDetails & {
    fieldCount?: number
    hasError?: boolean
    entries?: number
    vaults?: number
    locked?: number
    queryStatus?: number
    period?: number
    expiresAt?: number
  } {
    if (operation === "content.openMenu" && isRecord(value))
      return {
        hasMenuToken: hasMenuToken(value.token),
        fieldCount: Object.keys(value).length,
      }
    if (value === null) return { responseType: "null" }
    if (!isRecord(value)) {
      if (operation === "bitwarden.passwordsAvailability")
        return this.project({ availability: value, responseType: typeof value })
      if (operation === "popup.compareSite")
        return this.project({ comparison: value })
      return this.project({ responseType: typeof value })
    }
    if (
      operation === "content.passkeyCreate" ||
      operation === "content.passkeyGet"
    )
      return {
        ...this.project({ passkeyOutcome: value.kind }),
        fieldCount: Object.keys(value).length,
        ...(value.kind === "error" && { hasError: true }),
      }
    if (operation === "popup.takeView")
      return this.project({
        view: value.name,
        kind: value.kind,
        fresh: value.fresh,
        focusSearch: value.focusSearch,
        fromMenu: value.fromMenu,
      })
    const details = this.project(value)
    if (this.local && operation !== "options.appleProtocol")
      this.addLabels(details, value)
    if (operation === "popup.oneTimeCode")
      return {
        code: masked.code,
        ...(typeof value.period === "number" && { period: value.period }),
        ...(typeof value.expiresAt === "number" && {
          expiresAt: value.expiresAt,
        }),
      }
    if (operation === "options.appleProtocol") {
      return {
        fieldCount: Object.keys(value).length,
        ...(typeof value.STATUS === "number" && { queryStatus: value.STATUS }),
        ...(Array.isArray(value.Entries) && { entries: value.Entries.length }),
      }
    }
    if (value.phase !== undefined || operation === "apple.checkSetup")
      return { ...details, hasError: !!value.error }
    // Count only known collections. Their elements can contain credentials and site data.
    const hasVaults =
      operation === "popup.httpAuth" || operation === "popup.codeSetup"
    return {
      ...details,
      fieldCount: Object.keys(value).length,
      ...(operation === "popup.recent" &&
        Array.isArray(value.entries) && {
          entries: value.entries.length,
        }),
      ...(hasVaults &&
        Array.isArray(value.vaults) && { vaults: value.vaults.length }),
      ...(operation === "popup.codeSetup" &&
        Array.isArray(value.locked) && { locked: value.locked.length }),
    }
  }
}

export const localActivity = /* @__PURE__ */ new ActivityDetails(true)
export const sharedActivity = /* @__PURE__ */ new ActivityDetails(false)
