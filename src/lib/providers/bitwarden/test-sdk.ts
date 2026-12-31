import { createRequire } from "node:module"
import type { PureCrypto } from "@bitwarden/sdk-internal"
import {
  accountIdOf,
  saveAccount,
  saveSession,
  saveSync,
} from "./account-store"
import { KdfType, pureCryptoAdapter } from "./crypto"
import { vaultIdOf } from "./vault-id"
// The stored sync lives in IndexedDB, which Node lacks.
import "fake-indexeddb/auto"

/** The SDK's Node build, for tests; it runs the same WebAssembly as the extension. */
export const sdk = createRequire(import.meta.url)(
  "@bitwarden/sdk-internal/node/bitwarden_wasm_internal.js",
).PureCrypto as typeof PureCrypto

export const testVaultCrypto = pureCryptoAdapter(sdk)

/** Each suite gets its own key. Leave Match absent for legacy replies that omit it. */
export function loginFixtures({ omitMatch = false } = {}) {
  const userKey = sdk.make_user_key_aes256_cbc_hmac()
  const enc = (value: string) => sdk.symmetric_encrypt_string(value, userKey)
  function login(
    id: string,
    name: string,
    username: string,
    password: string,
    uri: string,
  ) {
    const address = { Uri: enc(uri) }
    return {
      Id: id,
      Type: 1,
      Edit: true,
      Reprompt: 0,
      Name: enc(name),
      Login: {
        Username: enc(username),
        Password: enc(password),
        Uris: [omitMatch ? address : { ...address, Match: null }],
      },
    }
  }
  return { userKey, enc, login }
}

/** Seeds an unlocked Bitwarden test account, active session, and optional encrypted sync payload. */
export async function seedUnlockedAccount(options: {
  server?: string
  userId: string
  email?: string
  name?: string
  userKey: Uint8Array
  accessToken?: string
  refreshToken?: string
  syncData?: Record<string, unknown>
}): Promise<{ accountId: string; vaultId: string }> {
  const server = options.server ?? "https://vault.example.test"
  const accountId = accountIdOf(server, options.userId)
  await saveAccount({
    id: accountId,
    userId: options.userId,
    email: options.email ?? `${options.userId}@example.test`,
    ...(options.name ? { name: options.name } : {}),
    server,
    kdf: { type: KdfType.Pbkdf2Sha256, iterations: 5000 },
    salt: "",
    wrappedUserKey: "unused",
    encryptedRefreshToken: "unused",
  })
  await saveSession(accountId, {
    userKey: options.userKey.toBase64(),
    accessToken: options.accessToken ?? "token",
    accessTokenExpiresAt: Date.now() + 60 * 60_000,
    refreshToken: options.refreshToken ?? "refresh",
  })
  if (options.syncData !== undefined) {
    await saveSync(accountId, {
      syncedAt: Date.now(),
      data: options.syncData,
    })
  }
  return { accountId, vaultId: vaultIdOf(accountId) }
}
