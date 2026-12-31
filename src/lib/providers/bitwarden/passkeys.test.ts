import { describe, expect, it } from "vitest"
import {
  COSE_ALG_ES256,
  credentialIdBase64Url,
  toBase64Url,
} from "@/lib/passkeys/webauthn"
import { decryptFido2Credentials } from "./decrypt"
import { VaultKeys } from "./keys"
import { passkeyVault } from "./test-passkey-server"
import { testVaultCrypto } from "./test-sdk"

const registration = {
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
}

describe("Bitwarden passkey storage and signing", () => {
  it("creates, encrypts, decrypts, lists, and signs Bitwarden passkeys and enforces excludeCredentials", async () => {
    const { provider, vaultId, ciphers, userKey } = await passkeyVault()
    const created = await provider.createPasskey(
      vaultId,
      "login-1",
      registration,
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
      challenge: registration.challenge,
      allowCredentials: [{ type: "public-key" as const, id: created.id }],
      origin: "https://example.com",
      crossOrigin: false,
    }
    await expect(
      provider.signPasskey(
        vaultId,
        "login-1",
        firstPasskey?.credentialId ?? "",
        getRequest,
        [],
      ),
    ).rejects.toMatchObject({ code: "unknownVault" })
    const assertion = await provider.signPasskey(
      vaultId,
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
        vaultId,
        null,
        {
          ...registration,
          excludeCredentials: [{ type: "public-key", id: created.id }],
        },
        await provider.vaults(),
      ),
    ).rejects.toMatchObject({ code: "invalidInput" })
  })

  it("lists a passkey only for its relying party, and with an allow list only when the list names it", async () => {
    const { provider, vaultId } = await passkeyVault()
    const created = await provider.createPasskey(
      vaultId,
      "login-1",
      registration,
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
    const within = await provider.vaults()
    const signing = provider.signPasskey(
      vaultId,
      "login-1",
      created.id,
      {
        rpId: "example.com",
        challenge: "AQID",
        allowCredentials: [],
        origin: "https://example.com",
        crossOrigin: false,
      },
      within,
    )
    const rejected = expect(signing).rejects.toMatchObject({ code: "locked" })
    await provider.lock(vaultId)
    await rejected
  })
})
