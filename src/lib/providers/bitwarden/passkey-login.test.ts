import { describe, expect, it, vi } from "vitest"
import { ApiError, type BitwardenApi } from "./api"
import { masterPasswordUnlockOf } from "./auth"
import { KdfType, stretchKey } from "./crypto"
import {
  type PasskeyAttempt,
  passkeyRequestOf,
  signInWithPasskey,
} from "./passkey-login"
import { sdk, testVaultCrypto } from "./test-sdk"

const device = { identifier: "device", name: "chrome" }
const email = "Someone@Example.com"

function accessToken(claims: Record<string, unknown>): string {
  const encode = (value: unknown) =>
    new TextEncoder()
      .encode(JSON.stringify(value))
      .toBase64({ alphabet: "base64url", omitPadding: true })
  return `${encode({ alg: "none" })}.${encode(claims)}.signature`
}

/** A user key and the keys a server keeps for a passkey set up to unlock it. */
async function passkeyAccount() {
  const userKey = sdk.make_user_key_aes256_cbc_hmac()
  const prfOutput = crypto.getRandomValues(new Uint8Array(32))
  const passkeyPrivateKey = sdk.rsa_generate_keypair()
  const prfOption = {
    EncryptedPrivateKey: sdk.wrap_decapsulation_key(
      passkeyPrivateKey,
      await stretchKey(prfOutput),
    ),
    EncryptedUserKey: sdk.encapsulate_key_unsigned(
      userKey,
      sdk.rsa_extract_public_key(passkeyPrivateKey),
    ),
    CredentialId: "credential",
    Transports: [],
  }
  const token = {
    access_token: accessToken({ sub: "user-1", email }),
    refresh_token: "refresh",
    UserDecryptionOptions: {
      HasMasterPassword: true,
      MasterPasswordUnlock: {
        Kdf: { KdfType: KdfType.Pbkdf2Sha256, Iterations: 600000 },
        MasterKeyEncryptedUserKey: "2.wrapped|user|key",
        Salt: email.toLowerCase(),
      },
      WebAuthnPrfOption: prfOption,
    },
  }
  return { userKey, prfOutput, token }
}

const attempt: Omit<PasskeyAttempt, "prfOutput"> = {
  token: "challenge-token",
  assertion: {
    id: "credential",
    rawId: "credential",
    authenticatorData: "authenticator-data",
    clientDataJSON: "client-data",
    signature: "signature",
    userHandle: "user-handle",
  },
}

describe("signInWithPasskey", () => {
  it("unlocks the user key with the PRF output, which the server never receives", async () => {
    const account = await passkeyAccount()
    const passkeyToken = vi.fn<BitwardenApi["passkeyToken"]>(
      async () => account.token,
    )
    const api = { passkeyToken } as unknown as BitwardenApi

    const signedIn = await signInWithPasskey(api, testVaultCrypto, device, {
      ...attempt,
      prfOutput: account.prfOutput,
    })

    expect(signedIn.userKey).toEqual(account.userKey)
    expect(signedIn.email).toBe(email)
    expect(signedIn.unlock).toEqual({
      kdf: { type: KdfType.Pbkdf2Sha256, iterations: 600000 },
      salt: email.toLowerCase(),
      wrappedUserKey: "2.wrapped|user|key",
    })
    const [token, deviceResponse] = passkeyToken.mock.lastCall ?? []
    expect(token).toBe("challenge-token")
    expect(JSON.parse(String(deviceResponse))).toEqual({
      id: "credential",
      rawId: "credential",
      type: "public-key",
      extensions: {},
      response: {
        authenticatorData: "authenticator-data",
        clientDataJSON: "client-data",
        signature: "signature",
        userHandle: "user-handle",
      },
    })
  })

  it("refuses a passkey that gave no PRF output without signing in to the server", async () => {
    const account = await passkeyAccount()
    const passkeyToken = vi.fn(async () => account.token)
    const api = { passkeyToken } as unknown as BitwardenApi
    await expect(
      signInWithPasskey(api, testVaultCrypto, device, {
        ...attempt,
        prfOutput: null,
      }),
    ).rejects.toMatchObject({ code: "bitwarden.passkeyNoEncryption" })
    expect(passkeyToken).not.toHaveBeenCalled()
  })

  it("reports a passkey the server turned down apart from a wrong password", async () => {
    const api = {
      passkeyToken: async () => {
        throw new ApiError(400, {
          error: "invalid_grant",
          ErrorModel: { Message: "Invalid credential." },
        })
      },
    } as unknown as BitwardenApi
    await expect(
      signInWithPasskey(api, testVaultCrypto, device, {
        ...attempt,
        prfOutput: new Uint8Array(32),
      }),
    ).rejects.toMatchObject({ code: "bitwarden.passkeyRejected" })
  })
})

describe("passkeyRequestOf", () => {
  const options = (rpId: string) => ({
    challenge: "challenge",
    rpId,
    userVerification: "required",
  })

  it("takes passkeys of the server's web vault and its parent domain", () => {
    const webVault = "https://vault.example.com"
    expect(passkeyRequestOf(options("vault.example.com"), webVault).rpId).toBe(
      "vault.example.com",
    )
    expect(passkeyRequestOf(options("example.com"), webVault).rpId).toBe(
      "example.com",
    )
  })

  it("refuses a server that asks for a passkey of another site", () => {
    expect(() =>
      passkeyRequestOf(options("github.com"), "https://vault.example.com"),
    ).toThrow("another site")
  })

  it("reports a challenge it cannot use as a sign-in that did not finish", () => {
    const webVault = "https://vault.example.com"
    for (const challenge of [
      { rpId: "vault.example.com" },
      options("github.com"),
    ]) {
      expect(() => passkeyRequestOf(challenge, webVault)).toThrow(
        expect.objectContaining({ code: "bitwarden.signInFailed" }),
      )
    }
  })
})

describe("masterPasswordUnlockOf", () => {
  it("reads servers that send only the older top-level fields, salting with the email address", () => {
    expect(
      masterPasswordUnlockOf(
        {
          Key: "2.wrapped|user|key",
          Kdf: KdfType.Argon2id,
          KdfIterations: 3,
          KdfMemory: 64,
          KdfParallelism: 4,
        },
        " Someone@Example.com ",
      ),
    ).toEqual({
      kdf: {
        type: KdfType.Argon2id,
        iterations: 3,
        memory: 64,
        parallelism: 4,
      },
      salt: "someone@example.com",
      wrappedUserKey: "2.wrapped|user|key",
    })
  })

  it("finds no master password unlock for an account without a master password", () => {
    expect(
      masterPasswordUnlockOf(
        { UserDecryptionOptions: { HasMasterPassword: false } },
        email,
      ),
    ).toBeNull()
  })
})
