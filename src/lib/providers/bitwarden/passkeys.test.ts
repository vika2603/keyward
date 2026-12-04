import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  COSE_ALG_ES256,
  credentialIdBase64Url,
  toBase64Url,
} from "@/lib/passkeys/webauthn"
import { accountIdOf } from "./account-store"
import { BitwardenProvider } from "./bitwarden-provider"
import { decryptFido2Credentials } from "./decrypt"
import { VaultKeys } from "./keys"
import { sdk, seedUnlockedAccount, testVaultCrypto } from "./test-sdk"
import { vaultIdOf } from "./vault-id"

const SERVER = "https://vault.example.test"
const ACCOUNT_ID = accountIdOf(SERVER, "user-p6")
const VAULT = vaultIdOf(ACCOUNT_ID)

const userKey = sdk.make_user_key_aes256_cbc_hmac()
const encUser = (text: string) => sdk.symmetric_encrypt_string(text, userKey)

function makeSync(ciphers: Record<string, unknown>[]) {
  return {
    Profile: { Organizations: [] },
    Folders: [],
    Collections: [],
    Ciphers: ciphers,
  }
}

describe("Bitwarden passkey storage and signing", () => {
  let ciphers: Record<string, unknown>[]
  let provider: BitwardenProvider

  beforeEach(async () => {
    fakeBrowser.reset()
    ciphers = [
      {
        Id: "login-1",
        Type: 1,
        Edit: true,
        Reprompt: 0,
        Name: encUser("Example"),
        Login: {
          Username: encUser("alice@example.com"),
          Password: encUser("secret"),
          Uris: [{ Uri: encUser("https://example.com"), Match: null }],
        },
      },
    ]

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init: RequestInit = {}) => {
        const target = String(url)
        const method = init.method ?? "GET"
        const body =
          typeof init.body === "string"
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : null

        if (target.endsWith("/ciphers") && method === "POST" && body) {
          const created = {
            Id: `cipher-${ciphers.length + 1}`,
            Type: body.type,
            Edit: true,
            Reprompt: 0,
            Name: body.name,
            Login: {
              Username: (body.login as Record<string, unknown>).username,
              Password: (body.login as Record<string, unknown>).password,
              Uris: (body.login as Record<string, unknown>).uris,
              Fido2Credentials: (body.login as Record<string, unknown>)
                .fido2Credentials,
            },
          }
          ciphers.push(created)
          return Response.json(created)
        }
        if (target.includes("/ciphers/") && method === "PUT" && body) {
          const id = target.split("/").pop()
          const index = ciphers.findIndex((c) => c.Id === id)
          if (index >= 0) {
            ciphers[index] = {
              ...ciphers[index],
              Name: body.name,
              Login: {
                ...(ciphers[index]?.Login as Record<string, unknown>),
                Fido2Credentials: (body.login as Record<string, unknown>)
                  .fido2Credentials,
              },
            }
          }
          return Response.json(ciphers[index] ?? {})
        }
        if (target.includes("/sync")) return Response.json(makeSync(ciphers))
        return Response.json({})
      }),
    )

    provider = new BitwardenProvider(async () => testVaultCrypto)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function seedUnlockedBitwarden() {
    await seedUnlockedAccount({
      server: SERVER,
      userId: "user-p6",
      email: "alice@example.test",
      userKey,
      syncData: makeSync(ciphers),
    })
  }

  it("creates, encrypts, decrypts, lists, and signs Bitwarden passkeys and enforces excludeCredentials", async () => {
    await seedUnlockedBitwarden()

    const challenge = toBase64Url(new Uint8Array([1, 2, 3, 4]))
    const userId = toBase64Url(new TextEncoder().encode("uid-alice"))

    // Attach a new passkey to existing login-1.
    const created = await provider.createPasskey(
      VAULT,
      "login-1",
      {
        rpId: "example.com",
        rpName: "Example",
        challenge,
        userId,
        userName: "alice@example.com",
        userDisplayName: "Alice",
        pubKeyCredParams: [COSE_ALG_ES256],
        excludeCredentials: [],
        origin: "https://example.com",
        crossOrigin: false,
      },
      await provider.vaults(),
    )

    expect(created.id).toBeTruthy()
    const { passkeys } = await provider.passkeysForRp(
      "example.com",
      [],
      await provider.vaults(),
    )
    expect(passkeys).toHaveLength(1)
    const firstPasskey = passkeys[0]
    expect(firstPasskey?.userName).toBe("alice@example.com")
    expect(credentialIdBase64Url(firstPasskey?.credentialId ?? "")).toBe(
      created.id,
    )

    // Verify Fido2Credentials are stored encrypted in the cipher and decrypt cleanly.
    const firstCipher = ciphers[0]
    expect(firstCipher).toBeDefined()
    const rawLogin = firstCipher?.Login as Record<string, unknown>
    const rawFido = (rawLogin.Fido2Credentials as Record<string, unknown>[])[0]
    expect(String(rawFido?.keyValue)).toMatch(/^2\./)
    const decrypted = decryptFido2Credentials(
      firstCipher ?? {},
      VaultKeys.fromProfile(testVaultCrypto, userKey, {}),
    )
    expect(decrypted).toHaveLength(1)
    expect(decrypted[0]?.rpId).toBe("example.com")

    // Sign an assertion using the stored Bitwarden passkey, only within the vaults given.
    const getRequest = {
      rpId: "example.com",
      challenge,
      allowCredentials: [{ type: "public-key" as const, id: created.id }],
      origin: "https://example.com",
      crossOrigin: false,
    }
    await expect(
      provider.signPasskey(
        VAULT,
        "login-1",
        firstPasskey?.credentialId ?? "",
        getRequest,
        [],
      ),
    ).rejects.toMatchObject({ code: "unknownVault" })
    const assertion = await provider.signPasskey(
      VAULT,
      "login-1",
      firstPasskey?.credentialId ?? "",
      getRequest,
      await provider.vaults(),
    )
    expect(assertion.id).toBe(created.id)
    expect(assertion.response.signature).toBeTruthy()

    // Attempting to re-register with excludeCredentials fails cleanly.
    await expect(
      provider.createPasskey(
        VAULT,
        null,
        {
          rpId: "example.com",
          rpName: "Example",
          challenge,
          userId,
          userName: "alice@example.com",
          userDisplayName: "Alice",
          pubKeyCredParams: [COSE_ALG_ES256],
          excludeCredentials: [{ type: "public-key", id: created.id }],
          origin: "https://example.com",
          crossOrigin: false,
        },
        await provider.vaults(),
      ),
    ).rejects.toMatchObject({ code: "invalidInput" })
  })

  it("lists a passkey only for its relying party, and with an allow list only when the list names it", async () => {
    await seedUnlockedBitwarden()
    const created = await provider.createPasskey(
      VAULT,
      "login-1",
      {
        rpId: "example.com",
        rpName: "Example",
        challenge: toBase64Url(new Uint8Array([1, 2, 3, 4])),
        userId: toBase64Url(new TextEncoder().encode("uid-alice")),
        userName: "alice@example.com",
        userDisplayName: "Alice",
        pubKeyCredParams: [COSE_ALG_ES256],
        excludeCredentials: [],
        origin: "https://example.com",
        crossOrigin: false,
      },
      await provider.vaults(),
    )
    const listedCount = async (rpId: string, allowedIds: string[]) => {
      const allowCredentials = allowedIds.map((id) => ({
        type: "public-key" as const,
        id,
      }))
      const { passkeys } = await provider.passkeysForRp(
        rpId,
        allowCredentials,
        await provider.vaults(),
      )
      return passkeys.length
    }

    expect(await listedCount("Example.COM", [])).toBe(1)
    expect(await listedCount("other.example", [])).toBe(0)
    expect(await listedCount("example.com", ["AAAA"])).toBe(0)
    expect(await listedCount("example.com", ["AAAA", created.id])).toBe(1)
  })
})
