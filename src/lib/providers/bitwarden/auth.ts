import { isRecord } from "@/lib/guards"
import { VaultError } from "../types"
import {
  ApiError,
  type BitwardenApi,
  type Device,
  kdfConfigOf,
  legacyKdfConfigOf,
  objectAt,
  type SecondFactor,
  type TokenResult,
  valueAt,
} from "./api"
import {
  type KdfConfig,
  masterKeySalt,
  masterPasswordHash,
  stretchKey,
  type VaultCrypto,
} from "./crypto"

/**
 * Second sign-in steps Keyward completes: a typed code, or a passkey or security key asked for in
 * a window of the web vault. Duo and SSO need the official web pages and are not offered.
 */
export type SecondStepMethod =
  | "securityKey"
  | "authenticator"
  | "email"
  | "recoveryCode"
  | "newDevice"

/** The second steps completed with a typed code, which a page may submit itself. */
export type CodeSecondStepMethod = Exclude<SecondStepMethod, "securityKey">

/** Both servers answer a master password that no longer matches with this message. */
const WRONG_PASSWORD_MESSAGE = /username or password is incorrect/i

const PROVIDER_OF: Record<Exclude<SecondStepMethod, "newDevice">, number> = {
  securityKey: 7,
  authenticator: 0,
  email: 1,
  recoveryCode: 8,
}

function methodsFromProviders(
  providers: number[],
  providerData: Record<string, unknown>,
): SecondStepMethod[] {
  const methods: SecondStepMethod[] = []
  // A server that cannot name the relying party sends no options for it.
  if (objectAt(providerData, String(PROVIDER_OF.securityKey)))
    methods.push("securityKey")
  if (providers.includes(PROVIDER_OF.authenticator))
    methods.push("authenticator")
  if (providers.includes(PROVIDER_OF.email)) methods.push("email")
  // A recovery code is accepted whenever another method is configured.
  if (providers.length) methods.push("recoveryCode")
  return methods
}

function secondFactor(method: SecondStepMethod, code: string): SecondFactor {
  if (method === "securityKey")
    return { kind: "twoFactor", provider: PROVIDER_OF.securityKey, token: code }
  const typed = code.replace(/\s/g, "")
  if (method === "newDevice") return { kind: "deviceVerification", code: typed }
  return { kind: "twoFactor", provider: PROVIDER_OF[method], token: typed }
}

/** What a sign-in keeps between the password step and the second step, in storage.session. */
export interface PendingLogin {
  email: string
  passwordHash: string
  masterKey: string
  kdf: KdfConfig
  salt: string
  methods: SecondStepMethod[]
}

/** A finished sign-in: the token response, the user key it unlocked and how to unlock it again. */
export interface SignedIn {
  email: string
  token: Record<string, unknown>
  userKey: Uint8Array
  unlock: MasterPasswordUnlock
}

/** What unlocking the account with its master password needs. */
export interface MasterPasswordUnlock {
  kdf: KdfConfig
  salt: string
  /** The user key wrapped with the stretched master key. */
  wrappedUserKey: string
}

async function signedInWithPassword(
  vaultCrypto: VaultCrypto,
  login: {
    email: string
    masterKey: Uint8Array<ArrayBuffer>
    kdf: KdfConfig
    salt: string
  },
  token: Record<string, unknown>,
): Promise<SignedIn> {
  const wrappedUserKey = masterPasswordUnlockOf(
    token,
    login.email,
  )?.wrappedUserKey
  if (!wrappedUserKey)
    throw new VaultError(
      "The server sent no account key",
      "bitwarden.noMasterPassword",
    )
  return {
    email: login.email,
    token,
    userKey: await unwrapUserKey(vaultCrypto, wrappedUserKey, login.masterKey),
    unlock: { kdf: login.kdf, salt: login.salt, wrappedUserKey },
  }
}

export type LoginStep =
  | { kind: "signedIn"; result: SignedIn }
  | { kind: "secondStep"; pending: PendingLogin }

export async function signIn(
  api: BitwardenApi,
  vaultCrypto: VaultCrypto,
  device: Device,
  credentials: { email: string; password: string },
): Promise<LoginStep> {
  const email = credentials.email.trim()
  const prelogin = await api.prelogin(email)
  const salt = masterKeySalt(email, prelogin.salt)
  const masterKey = vaultCrypto.deriveMasterKey(
    credentials.password,
    salt,
    prelogin.kdf,
  )
  const passwordHash = await masterPasswordHash(masterKey, credentials.password)
  const result = await api.passwordToken({ email, passwordHash }, device)
  if (result.kind === "token") {
    return {
      kind: "signedIn",
      result: await signedInWithPassword(
        vaultCrypto,
        { email, masterKey, kdf: prelogin.kdf, salt },
        result.body,
      ),
    }
  }
  const methods: SecondStepMethod[] =
    result.kind === "twoFactor"
      ? methodsFromProviders(result.providers, result.providerData)
      : ["newDevice"]
  if (!methods.length)
    throw new VaultError(
      "The account needs a two-step method this extension does not support",
      "bitwarden.method",
    )
  return {
    kind: "secondStep",
    pending: {
      email,
      passwordHash,
      masterKey: masterKey.toBase64(),
      kdf: prelogin.kdf,
      salt,
      methods,
    },
  }
}

export async function completeSecondStep(
  api: BitwardenApi,
  vaultCrypto: VaultCrypto,
  device: Device,
  pending: PendingLogin,
  method: SecondStepMethod,
  code: string,
): Promise<SignedIn> {
  let result: TokenResult
  try {
    result = await api.passwordToken(
      { email: pending.email, passwordHash: pending.passwordHash },
      device,
      secondFactor(method, code),
    )
  } catch (error) {
    const isRejectedKey =
      method === "securityKey" &&
      error instanceof ApiError &&
      error.status === 400 &&
      !WRONG_PASSWORD_MESSAGE.test(error.message)
    if (isRejectedKey) throw securityKeyRejected(error)
    throw error
  }
  if (result.kind !== "token") {
    if (method === "securityKey") throw securityKeyRejected()
    throw new VaultError("The code was not accepted", "bitwarden.auth")
  }
  return signedInWithPassword(
    vaultCrypto,
    {
      email: pending.email,
      masterKey: Uint8Array.fromBase64(pending.masterKey),
      kdf: pending.kdf,
      salt: pending.salt,
    },
    result.body,
  )
}

function securityKeyRejected(cause?: unknown): VaultError {
  return new VaultError(
    "The server did not accept the security key",
    "bitwarden.securityKeyRejected",
    { cause },
  )
}

/**
 * The newest security key challenge of a sign-in waiting for its second step. Asking for the
 * password grant again issues a fresh one: each server keeps only the latest, and Vaultwarden
 * spends it on any attempt.
 */
export async function securityKeyChallenge(
  api: BitwardenApi,
  device: Device,
  pending: PendingLogin,
): Promise<Record<string, unknown>> {
  const result = await api.passwordToken(
    { email: pending.email, passwordHash: pending.passwordHash },
    device,
  )
  const options =
    result.kind === "twoFactor"
      ? objectAt(result.providerData, String(PROVIDER_OF.securityKey))
      : undefined
  // Two-step login was changed or turned off since the password step; a new sign-in sees how.
  if (!options)
    throw new VaultError(
      "The server no longer asks for a security key",
      "bitwarden.noPendingSignIn",
    )
  return options
}

export async function unwrapUserKey(
  vaultCrypto: VaultCrypto,
  wrappedUserKey: string,
  masterKey: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array> {
  return vaultCrypto.unwrapUserKey(wrappedUserKey, await stretchKey(masterKey))
}

/**
 * How the account's master password unlocks it, from any token response: the newer servers' unlock
 * data, else the older top-level fields. Null when the account has no master password.
 */
export function masterPasswordUnlockOf(
  token: Record<string, unknown>,
  email: string,
): MasterPasswordUnlock | null {
  const options = objectAt(token, "UserDecryptionOptions")
  const unlock = objectAt(options, "MasterPasswordUnlock")
  if (unlock) {
    const wrappedUserKey = valueAt(unlock, "MasterKeyEncryptedUserKey")
    const salt = valueAt(unlock, "Salt")
    if (typeof wrappedUserKey !== "string") return null
    return {
      kdf: kdfConfigOf(objectAt(unlock, "Kdf")),
      salt: masterKeySalt(email, typeof salt === "string" ? salt : null),
      wrappedUserKey,
    }
  }
  const wrappedUserKey = valueAt(token, "Key")
  const hasMasterPassword = valueAt(options, "HasMasterPassword") !== false
  if (!hasMasterPassword || typeof wrappedUserKey !== "string") return null
  return {
    kdf: legacyKdfConfigOf(token),
    salt: masterKeySalt(email, null),
    wrappedUserKey,
  }
}

function malformedToken(detail: string, cause?: unknown): VaultError {
  return new VaultError(
    `Malformed access token: ${detail}`,
    "bitwarden.signInFailed",
    {
      cause,
    },
  )
}

function accessTokenClaims(accessToken: string): Record<string, unknown> {
  const payload = accessToken.split(".")[1]
  if (!payload) throw malformedToken("no payload")
  let claims: unknown
  try {
    claims = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.fromBase64(payload, { alphabet: "base64url" }),
      ),
    )
  } catch (error) {
    throw malformedToken("unreadable payload", error)
  }
  if (!isRecord(claims)) throw malformedToken("no claims")
  return claims
}

/** The user ID is the `sub` claim of the access token. */
export function userIdOf(accessToken: string): string {
  const userId = accessTokenClaims(accessToken).sub
  if (typeof userId !== "string") throw malformedToken("no user ID")
  return userId
}

/** The account's email address, from the `email` claim of the access token. */
export function emailOf(accessToken: string): string {
  const email = accessTokenClaims(accessToken).email
  if (typeof email !== "string") throw malformedToken("no email address")
  return email
}
