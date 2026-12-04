import type { PasskeyAssertion } from "@/lib/passkeys/passkey-assertion"
import { isValidRpId } from "@/lib/passkeys/webauthn"
import { VaultError } from "../types"
import {
  ApiError,
  type BitwardenApi,
  type Device,
  listOf,
  objectAt,
  valueAt,
} from "./api"
import { emailOf, masterPasswordUnlockOf, type SignedIn } from "./auth"
import { stretchKey, type VaultCrypto } from "./crypto"

/**
 * Bitwarden evaluates a passkey's PRF with the SHA-256 of this text; the output stretched like a
 * master key unwraps the passkey's own private key, which in turn decrypts the user key.
 */
const PRF_SALT_TEXT = "passwordless-login"

/** The PRF input every Bitwarden client asks a sign-in passkey for, in base64url. */
export async function passkeyPrfSalt(): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(PRF_SALT_TEXT),
  )
  return new Uint8Array(digest).toBase64({
    alphabet: "base64url",
    omitPadding: true,
  })
}

/** The parts of the server's assertion options that the browser call needs. */
export interface PasskeyRequest {
  /** Base64url. */
  challenge: string
  rpId: string
  timeout?: number
  userVerification: UserVerificationRequirement
}

const USER_VERIFICATION: readonly UserVerificationRequirement[] = [
  "required",
  "preferred",
  "discouraged",
]

/**
 * Reads the server's assertion options; the server asks for a discoverable credential. The extension
 * may claim any site as the relying party, so a server gets passkeys of its own web vault only.
 */
export function passkeyRequestOf(
  options: unknown,
  webVault: string,
): PasskeyRequest {
  const challenge = valueAt(options, "challenge")
  const rpId = valueAt(options, "rpId")
  const timeout = valueAt(options, "timeout")
  const userVerification = valueAt(options, "userVerification")
  if (typeof challenge !== "string" || typeof rpId !== "string")
    throw new VaultError(
      "The server sent an incomplete passkey challenge",
      "bitwarden.signInFailed",
    )
  if (!isValidRpId(rpId, webVault))
    throw new VaultError(
      `The server asked for a passkey of another site: ${rpId}`,
      "bitwarden.signInFailed",
    )
  return {
    challenge,
    rpId,
    timeout: typeof timeout === "number" ? timeout : undefined,
    userVerification:
      USER_VERIFICATION.find(
        (requirement) => requirement === userVerification,
      ) ?? "required",
  }
}

/** A passkey sign-in to finish: the token of the server's challenge, the assertion and the PRF output. */
export interface PasskeyAttempt {
  token: string
  assertion: PasskeyAssertion
  /** Missing when the passkey or the browser does not support PRF. */
  prfOutput: Uint8Array<ArrayBuffer> | null
}

/**
 * The assertion as the token request carries it. The server reads it with exact property names,
 * and its extension results stay empty: the PRF output never leaves the extension.
 */
function deviceResponseOf(assertion: PasskeyAssertion): string {
  return JSON.stringify({
    id: assertion.id,
    rawId: assertion.rawId,
    type: "public-key",
    extensions: {},
    response: {
      authenticatorData: assertion.authenticatorData,
      clientDataJSON: assertion.clientDataJSON,
      signature: assertion.signature,
      userHandle: assertion.userHandle,
    },
  })
}

/** Decrypts the user key with a passkey's PRF output and the keys the server keeps for that passkey. */
export async function userKeyFromPrf(
  vaultCrypto: VaultCrypto,
  prfOption: Record<string, unknown>,
  prfOutput: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array> {
  const encryptedPrivateKey = valueAt(prfOption, "EncryptedPrivateKey")
  const encryptedUserKey = valueAt(prfOption, "EncryptedUserKey")
  if (
    typeof encryptedPrivateKey !== "string" ||
    typeof encryptedUserKey !== "string"
  )
    throw new VaultError(
      "The server sent incomplete passkey keys",
      "bitwarden.passkeyNoEncryption",
    )
  const privateKey = vaultCrypto.unwrapPrivateKey(
    encryptedPrivateKey,
    await stretchKey(prfOutput),
  )
  return vaultCrypto.decapsulateKey(encryptedUserKey, privateKey)
}

/** A passkey set up to unlock the account, with the keys the server keeps for it. */
export interface PasskeyUnlockOption {
  /** Base64url, as the browser's `credential.id`. */
  credentialId: string
  prfOption: Record<string, unknown>
}

/** The passkeys that unlock the account, as its sync lists them; unlocking needs no server. */
export function passkeyUnlockOptionsOf(sync: unknown): PasskeyUnlockOption[] {
  const options = listOf(
    valueAt(objectAt(sync, "UserDecryption"), "WebAuthnPrfOptions"),
  )
  return options.flatMap((option) => {
    const credentialId = valueAt(option, "CredentialId")
    const hasKeys =
      typeof valueAt(option, "EncryptedPrivateKey") === "string" &&
      typeof valueAt(option, "EncryptedUserKey") === "string"
    const isUsable =
      typeof credentialId === "string" &&
      hasKeys &&
      typeof option === "object" &&
      option !== null
    return isUsable
      ? [{ credentialId, prfOption: option as Record<string, unknown> }]
      : []
  })
}

/** What a page needs to ask for a passkey that unlocks an account. */
export interface PasskeyUnlockRequest {
  rpId: string
  /** Base64url credential IDs of the passkeys that unlock the account. */
  credentialIds: string[]
}

export function passkeyWithoutEncryption(): VaultError {
  return new VaultError(
    "The passkey is not set up to unlock the vault",
    "bitwarden.passkeyNoEncryption",
  )
}

/**
 * Signs in with a passkey assertion. Only a passkey set up for vault encryption, whose PRF output
 * the browser returned, also unlocks the account; Keyward keeps no account it cannot unlock.
 */
export async function signInWithPasskey(
  api: BitwardenApi,
  vaultCrypto: VaultCrypto,
  device: Device,
  attempt: PasskeyAttempt,
): Promise<SignedIn> {
  // Without a PRF output the vault stays locked whatever the server answers, so the server is
  // not asked to sign in a device that would be dropped at once.
  const { prfOutput } = attempt
  if (!prfOutput) throw passkeyWithoutEncryption()
  let token: Record<string, unknown>
  try {
    token = await api.passkeyToken(
      attempt.token,
      deviceResponseOf(attempt.assertion),
      device,
    )
  } catch (error) {
    // The server gives one answer for an unknown passkey and for an extension it does not allow.
    if (error instanceof ApiError && error.status === 400)
      throw new VaultError(
        "The server did not accept the passkey",
        "bitwarden.passkeyRejected",
        { cause: error },
      )
    throw error
  }
  const prfOption = objectAt(
    objectAt(token, "UserDecryptionOptions"),
    "WebAuthnPrfOption",
  )
  if (!prfOption) throw passkeyWithoutEncryption()
  const email = emailOf(String(valueAt(token, "access_token")))
  const unlock = masterPasswordUnlockOf(token, email)
  if (!unlock)
    throw new VaultError(
      "The account has no master password",
      "bitwarden.noMasterPassword",
    )
  return {
    email,
    token,
    userKey: await userKeyFromPrf(vaultCrypto, prfOption, prfOutput),
    unlock,
  }
}
