import type {
  PasskeyAssertion,
  PasskeyAssertionRequest,
} from "@/lib/passkeys/passkey-assertion"
import { listOf, objectAt, valueAt } from "./api"
import { passkeyRequestOf } from "./passkey-login"

/**
 * Reads the options a server sends for a passkey or security key as the second sign-in step: a
 * challenge for the account's registered keys, and for a key registered for FIDO U2F, the app ID.
 */
export function securityKeyRequestOf(
  options: Record<string, unknown>,
  webVault: string,
): PasskeyAssertionRequest {
  const allowCredentials = listOf(valueAt(options, "allowCredentials")).flatMap(
    (credential) => {
      const id = valueAt(credential, "id")
      return typeof id === "string" ? [id] : []
    },
  )
  const appid = valueAt(objectAt(options, "extensions"), "appid")
  // The browser fails the whole request for an app ID that is not https, which a server at a
  // plain http address still names.
  const isUsableAppid =
    typeof appid === "string" && appid.startsWith("https://")
  return {
    ...passkeyRequestOf(options, webVault),
    allowCredentials,
    appid: isUsableAppid ? appid : undefined,
  }
}

/**
 * The second-step token for a security key assertion, shaped as the official clients send it.
 * Vaultwarden 1.37.5 refuses a token without `extensions`; the app ID result there tells the
 * server which relying party the signature is for.
 */
export function securityKeyTokenOf(
  assertion: PasskeyAssertion,
  appidUsed: boolean | null,
): string {
  return JSON.stringify({
    id: assertion.id,
    rawId: assertion.rawId,
    type: "public-key",
    extensions: appidUsed === null ? {} : { appid: appidUsed },
    response: {
      authenticatorData: assertion.authenticatorData,
      clientDataJson: assertion.clientDataJSON,
      signature: assertion.signature,
    },
  })
}
