import { describe, expect, it } from "vitest"
import {
  decryptVaultBackup,
  encryptVaultBackup,
  type VaultBackupPayload,
  verifyVaultBackup,
} from "./vault-backup"

const samplePayload: VaultBackupPayload = {
  vaultLabel: "personal@example.com",
  exportedAt: "2026-11-30T10:00:00.000Z",
  folders: [{ id: "f-1", name: "Work" }],
  logins: [
    {
      name: "GitHub",
      username: "alice",
      password: "correct-horse-battery-staple",
      uris: [{ uri: "https://github.com", match: null }],
      notes: "2FA backup",
      totp: "JBSWY3DPEHPK3PXP",
      customFields: [{ kind: "text", name: "org", value: "acme" }],
      folderId: "f-1",
      reprompt: false,
      fido2Credentials: [
        {
          credentialId: "cred-1",
          keyType: "public-key",
          keyAlgorithm: "ECDSA",
          keyCurve: "P-256",
          keyValue: "pkcs8-private-key-material",
          rpId: "github.com",
          rpName: "GitHub",
          userHandle: "user-handle-1",
          userName: "alice",
          userDisplayName: "Alice",
          counter: "0",
          discoverable: "true",
          creationDate: "2026-11-30T09:00:00.000Z",
        },
      ],
    },
  ],
  notes: [
    {
      name: "Recovery codes",
      text: "1111-2222",
      customFields: [],
      folderId: "f-1",
      reprompt: false,
    },
  ],
}

describe("vault-backup", () => {
  it("encrypts, verifies, and decrypts a vault snapshot with passkeys intact", async () => {
    const encrypted = await encryptVaultBackup(
      samplePayload,
      "backup-passphrase-123",
      1000,
    )
    expect(encrypted.format).toBe("keyward-encrypted-backup")
    expect(encrypted.version).toBe(1)
    expect(encrypted.cipher.data).not.toContain("correct-horse-battery-staple")
    expect(encrypted.cipher.data).not.toContain("pkcs8-private-key-material")

    const summary = await verifyVaultBackup(encrypted, "backup-passphrase-123")
    expect(summary).toEqual({
      vaultLabel: "personal@example.com",
      exportedAt: "2026-11-30T10:00:00.000Z",
      folderCount: 1,
      loginCount: 1,
      noteCount: 1,
    })

    const decrypted = await decryptVaultBackup(
      encrypted,
      "backup-passphrase-123",
    )
    expect(decrypted).toEqual(samplePayload)
  })

  it("rejects wrong passphrases and tampered ciphertexts", async () => {
    const encrypted = await encryptVaultBackup(
      samplePayload,
      "right-passphrase",
      1000,
    )
    await expect(
      verifyVaultBackup(encrypted, "wrong-passphrase"),
    ).rejects.toThrow()

    const tampered = {
      ...encrypted,
      cipher: {
        ...encrypted.cipher,
        data: `${encrypted.cipher.data.slice(0, -4)}AAAA`,
      },
    }
    await expect(
      decryptVaultBackup(tampered, "right-passphrase"),
    ).rejects.toThrow()
  })

  it("rejects malformed envelopes and out-of-range PBKDF2 iteration counts", async () => {
    const encrypted = await encryptVaultBackup(
      samplePayload,
      "right-passphrase",
      1000,
    )
    await expect(
      decryptVaultBackup({ format: "other", version: 1 }, "right-passphrase"),
    ).rejects.toThrow(/Not a valid/)
    await expect(
      decryptVaultBackup(
        {
          ...encrypted,
          kdf: { ...encrypted.kdf, iterations: 50_000_000 },
        },
        "right-passphrase",
      ),
    ).rejects.toThrow(/Not a valid/)
  })
})
