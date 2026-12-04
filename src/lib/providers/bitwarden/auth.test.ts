import { describe, expect, it, vi } from "vitest"
import { ApiError, type BitwardenApi } from "./api"
import {
  completeSecondStep,
  emailOf,
  type PendingLogin,
  securityKeyChallenge,
  signIn,
  userIdOf,
} from "./auth"
import { KdfType, type VaultCrypto } from "./crypto"

const pending: PendingLogin = {
  email: "someone@example.com",
  passwordHash: "hash",
  masterKey: new Uint8Array(32).toBase64(),
  kdf: { type: KdfType.Pbkdf2Sha256, iterations: 5000 },
  salt: "",
  methods: ["authenticator"],
}
const device = { identifier: "device", name: "chrome" }

/** A server that asks for a second step, with what each of its providers needs. */
function askingForSecondStep(
  providerData: Record<string, unknown>,
): BitwardenApi {
  return {
    prelogin: async () => ({ kdf: pending.kdf, salt: null }),
    passwordToken: async () => ({
      kind: "twoFactor",
      providers: Object.keys(providerData).map(Number),
      providerData,
    }),
  } as unknown as BitwardenApi
}

const securityKeyOptions = {
  challenge: "challenge",
  rpId: "vault.example.com",
  allowCredentials: [{ type: "public-key", id: "credential" }],
  userVerification: "discouraged",
}

describe("signIn", () => {
  const vaultCrypto = {
    deriveMasterKey: () => new Uint8Array(32),
  } as unknown as VaultCrypto
  const credentials = { email: pending.email, password: "password" }

  it("offers a passkey or security key first when the server sends its challenge", async () => {
    const step = await signIn(
      askingForSecondStep({ "0": null, "7": securityKeyOptions }),
      vaultCrypto,
      device,
      credentials,
    )
    expect(step).toMatchObject({
      kind: "secondStep",
      pending: { methods: ["securityKey", "authenticator", "recoveryCode"] },
    })
  })

  it("leaves out a security key the server sends no challenge for", async () => {
    // Vaultwarden does so when its domain is not set up.
    const step = await signIn(
      askingForSecondStep({ "0": null, "7": null }),
      vaultCrypto,
      device,
      credentials,
    )
    expect(step).toMatchObject({
      kind: "secondStep",
      pending: { methods: ["authenticator", "recoveryCode"] },
    })
  })
})

describe("securityKeyChallenge", () => {
  it("asks the server again for its newest challenge", async () => {
    const api = askingForSecondStep({ "7": securityKeyOptions })
    await expect(securityKeyChallenge(api, device, pending)).resolves.toEqual(
      securityKeyOptions,
    )
  })

  it("asks to start again when the server no longer asks for a security key", async () => {
    const api = askingForSecondStep({ "0": null })
    await expect(
      securityKeyChallenge(api, device, pending),
    ).rejects.toMatchObject({ code: "bitwarden.noPendingSignIn" })
  })
})

describe("completeSecondStep", () => {
  it("reports a code the server did not accept with the sign-in error code", async () => {
    const api = askingForSecondStep({ "0": null })
    await expect(
      completeSecondStep(
        api,
        {} as VaultCrypto,
        device,
        pending,
        "authenticator",
        "000000",
      ),
    ).rejects.toMatchObject({ code: "bitwarden.auth" })
  })

  it("sends a security key's token as it is, for provider 7", async () => {
    const passwordToken = vi.fn<BitwardenApi["passwordToken"]>(async () => {
      throw new ApiError(400, {
        error: "invalid_grant",
        ErrorModel: { Message: "Two-step token is invalid. Try again." },
      })
    })
    const api = { passwordToken } as unknown as BitwardenApi
    const token = '{"id":"credential","response":{"signature":"a b"}}'

    await expect(
      completeSecondStep(
        api,
        {} as VaultCrypto,
        device,
        pending,
        "securityKey",
        token,
      ),
    ).rejects.toMatchObject({ code: "bitwarden.securityKeyRejected" })
    expect(passwordToken.mock.lastCall?.[2]).toEqual({
      kind: "twoFactor",
      provider: 7,
      token,
    })
  })

  it("reports a master password the server no longer accepts as such, not as the key", async () => {
    const api = {
      passwordToken: async () => {
        throw new ApiError(400, {
          error: "invalid_grant",
          ErrorModel: {
            Message: "Username or password is incorrect. Try again.",
          },
        })
      },
    } as unknown as BitwardenApi
    await expect(
      completeSecondStep(
        api,
        {} as VaultCrypto,
        device,
        pending,
        "securityKey",
        "{}",
      ),
    ).rejects.toMatchObject({ code: "bitwarden.auth" })
  })
})

describe("access token claims", () => {
  const tokenWith = (claims: unknown) =>
    `header.${new TextEncoder().encode(JSON.stringify(claims)).toBase64({ alphabet: "base64url" })}.signature`

  it("reads the user ID and email address", () => {
    const token = tokenWith({ sub: "user-1", email: "someone@example.com" })
    expect(userIdOf(token)).toBe("user-1")
    expect(emailOf(token)).toBe("someone@example.com")
  })

  it("reports a token it cannot read as a sign-in that did not finish", () => {
    for (const token of [
      "no-payload",
      "header.%%%.signature",
      tokenWith(["not", "claims"]),
      tokenWith({ email: "someone@example.com" }),
    ]) {
      expect(() => userIdOf(token)).toThrow(
        expect.objectContaining({ code: "bitwarden.signInFailed" }),
      )
    }
  })
})
