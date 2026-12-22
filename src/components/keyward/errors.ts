import type { ErrorCode } from "@/lib/error-codes"
import { type MessageKey, t } from "@/lib/i18n"
import { RequestError } from "@/lib/messaging"
import { VaultError } from "@/lib/providers/types"

/** Codes that mean the user replaced or closed the action; they need no message. */
type SilentCode = "cancelled" | "overlay.closed"

const SILENT_CODES: ReadonlySet<string> = new Set<SilentCode>([
  "cancelled",
  "overlay.closed",
])

/**
 * Codes without a message of their own: an unexpected failure, which gets a general message, and a
 * server error, which quotes what the server said, when it said anything.
 */
type GeneralCode = "internal" | "bitwarden.api"

type MessagedCode = Exclude<ErrorCode, SilentCode | GeneralCode>

const MESSAGES: Record<MessagedCode, MessageKey> = {
  forbidden: "error.forbidden",
  locked: "error.locked",
  network: "error.network",
  "alias.auth": "error.alias.auth",
  "alias.rate": "error.alias.rate",
  "alias.timeout": "error.alias.timeout",
  "alias.response": "error.alias.response",
  interrupted: "error.interrupted",
  invalidInput: "error.invalidInput",
  invalidSite: "error.invalidSite",
  notFound: "error.notFound",
  unknownLogin: "error.notFound",
  unknownVault: "error.unknownVault",
  notWebPage: "error.notWebPage",
  fillDisabled: "error.fillDisabled",
  linkIneffective: "error.linkIneffective",
  insecureHttp: "error.insecureHttp",
  pageChanged: "error.pageChanged",
  clipboard: "error.clipboard",
  noResponse: "error.unsupported.detail",
  unsupported: "error.unsupported.detail",
  noCode: "error.noCode",
  noPassword: "error.noPassword",
  invalidCodeKey: "error.invalidCodeKey",
  noSetup: "error.noSetup",
  notEditable: "error.notEditable",
  "apple.unavailable": "error.apple.unavailable",
  "apple.disabled": "error.apple.disabled",
  "apple.wrongCode": "error.apple.wrongCode",
  "apple.refused": "error.apple.refused",
  "apple.protocol": "error.apple.protocol",
  "apple.unsupported": "error.apple.unsupported",
  "apple.noPairing": "error.apple.noPairing",
  "apple.notSaved": "error.apple.notSaved",
  "apple.usernameUnchanged": "error.apple.usernameUnchanged",
  "apple.saveUnconfirmed": "error.apple.saveUnconfirmed",
  "apple.emptyUsername": "error.apple.emptyUsername",
  "apple.emptyPassword": "error.apple.emptyPassword",
  "apple.unsupportedSite": "error.apple.unsupportedSite",
  "apple.passwordMismatch": "error.apple.passwordMismatch",
  "apple.ambiguousCode": "error.apple.ambiguousCode",
  "apple.query": "error.apple.query",
  "bitwarden.wrongPassword": "error.bitwarden.wrongPassword",
  "bitwarden.auth": "error.bitwarden.auth",
  "bitwarden.signedOut": "error.bitwarden.signedOut",
  "bitwarden.noPendingSignIn": "error.bitwarden.noPendingSignIn",
  "bitwarden.method": "error.bitwarden.method",
  "bitwarden.reprompt": "error.bitwarden.reprompt",
  "bitwarden.noData": "error.bitwarden.noData",
  "bitwarden.passkeyRejected": "error.bitwarden.passkeyRejected",
  "bitwarden.passkeyNoEncryption": "error.bitwarden.passkeyNoEncryption",
  "bitwarden.securityKeyRejected": "error.bitwarden.securityKeyRejected",
  "bitwarden.noMasterPassword": "error.bitwarden.noMasterPassword",
  "bitwarden.signInFailed": "error.bitwarden.signInFailed",
}

function isMessagedCode(code: string): code is MessagedCode {
  return Object.hasOwn(MESSAGES, code)
}

/**
 * A message for the user, or null when the error needs none. The only text of an error that shows
 * is a message the Bitwarden server wrote for users; an unexpected error shows a general message
 * and goes to the console.
 */
export function errorMessage(error: unknown): string | null {
  const code = errorCodeOf(error)
  const text = error instanceof Error ? error.message : String(error)
  const quotesServer = code === "bitwarden.api" && text !== ""
  if (quotesServer) return t("error.bitwarden.api", { message: text })
  const isExpected =
    code !== null &&
    (SILENT_CODES.has(code) || isMessagedCode(code) || code === "bitwarden.api")
  if (!isExpected) console.warn("Keyward: an action failed", error)
  return failureMessage(code)
}

/**
 * The message of a failure known by its code alone; null when it needs none. A code without a
 * message of its own, such as one from a newer background, gets the general message.
 */
export function failureMessage(code: string | null): string | null {
  if (code === null) return t("error.internal")
  if (SILENT_CODES.has(code)) return null
  if (code === "bitwarden.api") return t("error.bitwarden.apiWithoutMessage")
  return codeMessage(code) ?? t("error.internal")
}

/**
 * The translated message of an error code; null for a code without one of its own, such as one
 * whose message quotes the error's text.
 */
export function codeMessage(code: string): string | null {
  return isMessagedCode(code) ? t(MESSAGES[code]) : null
}

/**
 * Codes a vault's listing fails with whose message says why the vault did not load. Other codes,
 * such as a sync's authentication reply, have messages meant for a form or quote the server.
 */
const LOAD_FAILURE_CODES: ReadonlySet<string> = new Set<ErrorCode>([
  "network",
  "apple.unavailable",
  "apple.query",
  "bitwarden.signedOut",
  "bitwarden.noData",
])

/** Why a vault did not load, translated; null when its error has no code that says so. */
export function loadFailureMessage(code: string | undefined): string | null {
  if (code === undefined || !LOAD_FAILURE_CODES.has(code)) return null
  return codeMessage(code)
}

/**
 * The code of an error from the background or of a VaultError thrown in the view; null for any
 * other error.
 */
export function errorCodeOf(error: unknown): string | null {
  const carriesCode =
    error instanceof RequestError || error instanceof VaultError
  return carriesCode ? error.code : null
}

/**
 * Whether the background lacks the request, as one still running code from before an update does.
 * Backgrounds built before `unsupported` existed leave such requests unanswered.
 */
export function isUnsupportedRequest(error: unknown): boolean {
  const code = errorCodeOf(error)
  return code === "unsupported" || code === "noResponse"
}
