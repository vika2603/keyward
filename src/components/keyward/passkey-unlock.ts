import { callBackground } from "@/background/api"
import { requestPasskeyAssertion } from "@/lib/passkeys/passkey-assertion"
import {
  type PasskeyUnlockRequest,
  passkeyPrfSalt,
} from "@/lib/providers/bitwarden/passkey-login"

/**
 * Unlocks an account with one of its unlock passkeys; false when the user closed the passkey
 * dialog. Unlocking involves no server, so the extension page asks itself, claiming the web
 * vault's host as the relying party.
 */
export async function unlockWithPasskey(
  accountId: string,
  request: PasskeyUnlockRequest,
): Promise<boolean> {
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
  if (outcome.kind === "cancelled") return false
  if (outcome.kind === "failed") throw new Error(outcome.message)
  await callBackground("bitwarden.unlockWithPasskey", {
    accountId,
    credentialId: outcome.assertion.id,
    prfOutput: outcome.prfOutput,
  })
  return true
}
