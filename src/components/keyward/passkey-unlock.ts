import { callBackground } from "@/background/api"
import { requestPasskeyAssertion } from "@/lib/passkeys/passkey-assertion"
import { passkeyPrfSalt } from "@/lib/providers/bitwarden/passkey-login"
import type { PasskeyUnlockRequest } from "@/lib/providers/types"
import { VaultError } from "@/lib/providers/types"

/** What unlocks an account: the passkey's base64url ID and PRF output, null when the browser gave none. */
interface PasskeyUnlockAnswer {
  credentialId: string
  prfOutput: string | null
}

/** Chrome's Feature Policy API, which the DOM type library leaves out. */
interface FeaturePolicy {
  allowsFeature(feature: string): boolean
}

declare global {
  interface Document {
    readonly featurePolicy?: FeaturePolicy
  }
}

/**
 * Whether this document may ask for a passkey. A web page's Permissions-Policy can forbid it to the
 * frames the page embeds; a browser without the policy API is taken to allow it.
 */
export function canAskForPasskey(): boolean {
  return (
    document.featurePolicy?.allowsFeature("publickey-credentials-get") ?? true
  )
}

/**
 * Asks for one of an account's unlock passkeys; null when the user closed the passkey dialog.
 * Unlocking involves no server, so the extension page asks itself, claiming the web vault's host
 * as the relying party.
 */
export async function askForUnlockPasskey(
  request: PasskeyUnlockRequest,
): Promise<PasskeyUnlockAnswer | null> {
  const outcome = await requestPasskeyAssertion({
    // Nothing checks the signature, so any challenge will do.
    challenge: crypto
      .getRandomValues(new Uint8Array(32))
      .toBase64({ alphabet: "base64url", omitPadding: true }),
    rpId: request.rpId,
    userVerification: "required",
    allowCredentials: request.credentialIds,
    prfSalt: await passkeyPrfSalt(),
  })
  if (outcome.kind === "cancelled") return null
  if (outcome.kind === "failed")
    throw new VaultError(outcome.message, "bitwarden.signInFailed")
  return {
    credentialId: outcome.assertion.id,
    prfOutput: outcome.prfOutput,
  }
}

/** Unlocks an account with one of its unlock passkeys; false when the user closed the passkey dialog. */
export async function unlockWithPasskey(
  accountId: string,
  request: PasskeyUnlockRequest,
): Promise<boolean> {
  const answer = await askForUnlockPasskey(request)
  if (!answer) return false
  await callBackground("bitwarden.unlockWithPasskey", { accountId, ...answer })
  return true
}
