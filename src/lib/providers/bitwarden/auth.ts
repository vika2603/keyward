import { VaultError } from "../types"
import {
  type BitwardenApi,
  type Device,
  kdfConfigOf,
  legacyKdfConfigOf,
  objectAt,
  type SecondFactor,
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
 * Second sign-in steps that can be completed with a typed code. WebAuthn, Duo and SSO need the
 * official web pages and are not offered.
 */
export type SecondStepMethod =
  | "authenticator"
  | "email"
  | "recoveryCode"
  | "newDevice"

const PROVIDER_OF: Record<Exclude<SecondStepMethod, "newDevice">, number> = {
  authenticator: 0,
  email: 1,
  recoveryCode: 8,
}

function methodsFromProviders(providers: number[]): SecondStepMethod[] {
  const methods: SecondStepMethod[] = []
  if (providers.includes(PROVIDER_OF.authenticator))
    methods.push("authenticator")
  if (providers.includes(PROVIDER_OF.email)) methods.push("email")
  // A recovery code is accepted whenever another method is configured.
  if (providers.length) methods.push("recoveryCode")
  return methods
}

function secondFactor(method: SecondStepMethod, code: string): SecondFactor {
  const token = code.replace(/\s/g, "")
  if (method === "newDevice") return { kind: "deviceVerification", code: token }
  return { kind: "twoFactor", provider: PROVIDER_OF[method], token }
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
  if (!wrappedUserKey) throw new Error("The server sent no account key")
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
      ? methodsFromProviders(result.providers)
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
  const result = await api.passwordToken(
    { email: pending.email, passwordHash: pending.passwordHash },
    device,
    secondFactor(method, code),
  )
  if (result.kind !== "token")
    throw new VaultError("The code was not accepted", "bitwarden.auth")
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

function accessTokenClaims(accessToken: string): Record<string, unknown> {
  const payload = accessToken.split(".")[1]
  if (!payload) throw new Error("Malformed access token")
  const claims: unknown = JSON.parse(
    new TextDecoder().decode(
      Uint8Array.fromBase64(payload, { alphabet: "base64url" }),
    ),
  )
  if (!claims || typeof claims !== "object")
    throw new Error("Malformed access token")
  return claims as Record<string, unknown>
}

/** The user ID is the `sub` claim of the access token. */
export function userIdOf(accessToken: string): string {
  const userId = accessTokenClaims(accessToken).sub
  if (typeof userId !== "string") throw new Error("Access token has no user ID")
  return userId
}

/** The account's email address, from the `email` claim of the access token. */
export function emailOf(accessToken: string): string {
  const email = accessTokenClaims(accessToken).email
  if (typeof email !== "string")
    throw new Error("Access token has no email address")
  return email
}
