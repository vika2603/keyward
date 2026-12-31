import { ERROR_MESSAGES, type ErrorCode } from "@/lib/error-codes"
import { t } from "@/lib/i18n"
import { RequestError } from "@/lib/messaging"
import { VaultError } from "@/lib/providers/types"

function isErrorCode(code: string): code is ErrorCode {
  return Object.hasOwn(ERROR_MESSAGES, code)
}

/**
 * A message for the user, or null when the error needs none. The only text of an error that shows
 * is a message the Bitwarden server wrote for users. Unexpected errors can contain sensitive
 * data and stay out of logs.
 */
export function errorMessage(error: unknown): string | null {
  const code = errorCodeOf(error)
  const text = error instanceof Error ? error.message : String(error)
  const quotesServer = code === "bitwarden.api" && text !== ""
  if (quotesServer) return t("error.bitwarden.api", { message: text })
  return failureMessage(code)
}

/**
 * The message of a failure known by its code alone; null when it needs none. A code without a
 * message of its own, such as one from a newer background, gets the general message.
 */
export function failureMessage(code: string | null): string | null {
  const key =
    code !== null && isErrorCode(code) ? ERROR_MESSAGES[code] : "error.internal"
  return key === null ? null : t(key)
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
  return failureMessage(code)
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
