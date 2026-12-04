import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { StoredPasskey } from "@/lib/passkeys/types"
import type { VaultInfo } from "../types"
import { accountIdOf } from "./account-store"
import { runSecurityAudit } from "./audit"
import { BitwardenProvider } from "./bitwarden-provider"
import { decryptLogin } from "./decrypt"
import { summaryOf } from "./item-helpers"
import { VaultKeys } from "./keys"
import { encryptFido2Credential } from "./requests"
import { sdk, seedUnlockedAccount, testVaultCrypto } from "./test-sdk"
import type { Vault } from "./vault-cache"
import { vaultIdOf } from "./vault-id"

const userKey = sdk.make_user_key_aes256_cbc_hmac()
const keys = VaultKeys.fromProfile(testVaultCrypto, userKey, {})
const enc = (text: string) => sdk.symmetric_encrypt_string(text, userKey)

function makeLoginCipher(options: {
  id: string
  name: string
  username: string
  password: string
  uri: string
  revisionDate?: string
  /** Null for a password never changed; the revision date when left out. */
  passwordRevisionDate?: string | null
  creationDate?: string
  reprompt?: number
  edit?: boolean
  passkeys?: StoredPasskey[]
}): Record<string, unknown> {
  return {
    Id: options.id,
    Type: 1,
    Edit: options.edit ?? true,
    Reprompt: options.reprompt ?? 0,
    Name: enc(options.name),
    RevisionDate: options.revisionDate ?? "2026-11-20T00:00:00.000Z",
    CreationDate: options.creationDate ?? null,
    Login: {
      Username: enc(options.username),
      Password: enc(options.password),
      PasswordRevisionDate:
        options.passwordRevisionDate === undefined
          ? (options.revisionDate ?? "2026-11-20T00:00:00.000Z")
          : options.passwordRevisionDate,
      Uris: [{ Uri: enc(options.uri), Match: null }],
      ...(options.passkeys
        ? {
            Fido2Credentials: options.passkeys.map((cred) =>
              encryptFido2Credential(cred, keys, userKey),
            ),
          }
        : {}),
    },
  }
}

function makeAuditedVault(info: VaultInfo, ciphers: Record<string, unknown>[]) {
  const items = ciphers
    .map((cipher) => decryptLogin(cipher, keys))
    .filter((item) => item !== null)
  const vault: Vault = {
    keys,
    ciphers,
    noteCiphers: [],
    items,
    notes: [],
    trashed: [],
    trashedCiphers: [],
    archived: [],
    archivedCiphers: [],
    groups: { organizations: [], folders: [], collections: [] },
    equivalentDomains: [],
    version: "audited",
  }
  return { info, vault }
}

describe("runSecurityAudit cross-vault conflicts", () => {
  it("detects cross-vault mismatches and duplicates sorted newest-modified first", async () => {
    const workInfo: VaultInfo = {
      id: "bitwarden:work",
      kind: "bitwarden",
      label: "Work",
      status: "ready",
    }
    const personalInfo: VaultInfo = {
      id: "bitwarden:personal",
      kind: "bitwarden",
      label: "Personal",
      status: "ready",
    }

    const workVault = makeAuditedVault(workInfo, [
      makeLoginCipher({
        id: "w-gh",
        name: "GitHub",
        username: "alice@example.com",
        password: "Newer-Strong-Password!99",
        uri: "https://github.com/login",
        passwordRevisionDate: "2026-11-29T12:00:00.000Z",
      }),
      makeLoginCipher({
        id: "w-gl",
        name: "GitLab",
        username: "alice",
        password: "Same-Strong-Password!88",
        uri: "https://gitlab.com",
        passwordRevisionDate: "2026-11-25T12:00:00.000Z",
      }),
    ])
    const personalVault = makeAuditedVault(personalInfo, [
      makeLoginCipher({
        id: "p-gh",
        name: "GitHub Old",
        username: "ALICE@example.com",
        password: "Older-Strong-Password!77",
        uri: "https://gist.github.com",
        passwordRevisionDate: "2026-11-10T12:00:00.000Z",
      }),
      makeLoginCipher({
        id: "p-gl",
        name: "GitLab Copy",
        username: "alice",
        password: "Same-Strong-Password!88",
        uri: "https://gitlab.com",
        passwordRevisionDate: "2026-11-24T12:00:00.000Z",
      }),
      makeLoginCipher({
        id: "p-only",
        name: "Solo",
        username: "alice",
        password: "Unique-Strong-Password!66",
        uri: "https://solo.example.org",
      }),
    ])

    const report = await runSecurityAudit([workVault, personalVault], summaryOf)
    expect(report.conflicts).toHaveLength(2)
    // Mismatches are sorted before duplicates.
    expect(report.conflicts[0]).toMatchObject({
      site: "github.com",
      kind: "mismatch",
    })
    expect(report.conflicts[0]?.entries.map((e) => e.vault.id)).toEqual([
      workInfo.id,
      personalInfo.id,
    ])
    expect(report.conflicts[1]).toMatchObject({
      site: "gitlab.com",
      kind: "duplicate",
    })
  })

  it("dates a password never changed by its item's creation, however recently the item was edited", async () => {
    const firstInfo: VaultInfo = {
      id: "bitwarden:first",
      kind: "bitwarden",
      label: "First",
      status: "ready",
    }
    const secondInfo: VaultInfo = { ...firstInfo, id: "bitwarden:second" }
    const renamedLately = (vault: VaultInfo, creationDate: string) =>
      makeAuditedVault(vault, [
        makeLoginCipher({
          id: `${vault.id}-shop`,
          name: "Shop",
          username: "alice",
          password: `password of ${vault.id}`,
          uri: "https://shop.example.com",
          creationDate,
          revisionDate: "2026-12-01T00:00:00.000Z",
          passwordRevisionDate: null,
        }),
      ])
    const changedInMarch = makeAuditedVault(secondInfo, [
      makeLoginCipher({
        id: "second-shop",
        name: "Shop",
        username: "alice",
        password: "changed in March",
        uri: "https://shop.example.com",
        creationDate: "2026-01-01T00:00:00.000Z",
        revisionDate: "2026-03-01T00:00:00.000Z",
        passwordRevisionDate: "2026-03-01T00:00:00.000Z",
      }),
    ])
    const createdLater = makeAuditedVault(secondInfo, [
      makeLoginCipher({
        id: "second-shop",
        name: "Shop",
        username: "alice",
        password: "set in February",
        uri: "https://shop.example.com",
        creationDate: "2026-02-01T00:00:00.000Z",
        revisionDate: "2026-02-01T00:00:00.000Z",
        passwordRevisionDate: null,
      }),
    ])
    const newestOf = async (second: typeof changedInMarch) => {
      const report = await runSecurityAudit(
        [renamedLately(firstInfo, "2026-01-01T00:00:00.000Z"), second],
        summaryOf,
      )
      return report.conflicts[0]?.entries[0]?.login.id
    }

    expect(await newestOf(changedInMarch)).toBe("second-shop")
    expect(await newestOf(createdLater)).toBe("second-shop")
  })
})

describe("Bitwarden passkey details, background read, and deletion", () => {
  const SERVER = "https://vault.example.test"
  const ACCOUNT_ID = accountIdOf(SERVER, "user-pk")
  const VAULT = vaultIdOf(ACCOUNT_ID)
  let ciphers: Record<string, unknown>[]
  let provider: BitwardenProvider

  const passkey1: StoredPasskey = {
    credentialId: "cred-1",
    keyType: "public-key",
    keyAlgorithm: "ECDSA",
    keyCurve: "P-256",
    keyValue: "secret-private-key-1",
    rpId: "github.com",
    rpName: "GitHub",
    userHandle: "u-1",
    userName: "alice",
    userDisplayName: "Alice",
    counter: "0",
    discoverable: "true",
    creationDate: "2026-11-29T00:00:00.000Z",
  }
  const passkey2: StoredPasskey = {
    ...passkey1,
    credentialId: "cred-2",
    keyValue: "secret-private-key-2",
    userName: "alice-work",
  }

  beforeEach(async () => {
    fakeBrowser.reset()
    ciphers = [
      makeLoginCipher({
        id: "login-1",
        name: "GitHub",
        username: "alice",
        password: "secret",
        uri: "https://github.com",
        passkeys: [passkey1, passkey2],
      }),
    ]
    await seedUnlockedAccount({
      server: SERVER,
      userId: "user-pk",
      email: "alice@example.com",
      userKey,
    })

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init: RequestInit = {}) => {
        const target = String(url)
        const method = init.method ?? "GET"
        const body =
          typeof init.body === "string"
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : null
        if (target.includes("/ciphers/") && method === "PUT" && body) {
          const id = target.split("/").pop()
          const index = ciphers.findIndex((c) => c.Id === id)
          if (index >= 0) {
            ciphers[index] = {
              ...ciphers[index],
              Login: {
                ...(ciphers[index]?.Login as Record<string, unknown>),
                Fido2Credentials: (body.login as Record<string, unknown>)
                  .fido2Credentials,
              },
            }
          }
          return Response.json(ciphers[index] ?? {})
        }
        if (target.includes("/sync")) {
          return Response.json({
            Profile: { Organizations: [] },
            Folders: [],
            Collections: [],
            Ciphers: ciphers,
          })
        }
        return Response.json({})
      }),
    )

    provider = new BitwardenProvider(async () => testVaultCrypto)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("shows metadata in details, keeps private keys out of editable(), and removes one passkey", async () => {
    const details = await provider.details(VAULT, "login-1", null)
    expect(details.passkeys).toEqual([
      {
        credentialId: "cred-1",
        rpId: "github.com",
        userName: "alice",
        userDisplayName: "Alice",
        creationDate: "2026-11-29T00:00:00.000Z",
      },
      {
        credentialId: "cred-2",
        rpId: "github.com",
        userName: "alice-work",
        userDisplayName: "Alice",
        creationDate: "2026-11-29T00:00:00.000Z",
      },
    ])

    const editable = await provider.editable(VAULT, "login-1")
    expect("fido2Credentials" in editable).toBe(false)

    const rawPasskeys = await provider.passkeys(VAULT, "login-1")
    expect(rawPasskeys).toHaveLength(2)
    expect(rawPasskeys[0]?.keyValue).toBe("secret-private-key-1")

    await provider.removePasskey(VAULT, "login-1", "cred-1")
    const after = await provider.details(VAULT, "login-1", null)
    expect(after.passkeys?.map((p) => p.credentialId)).toEqual(["cred-2"])
  })
})
