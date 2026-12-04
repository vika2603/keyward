import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { loadSync, removeAccount, saveAccount, saveSync } from "./account-store"
import { KdfType } from "./crypto"
import { loadPayload } from "./sync-payloads"
import "fake-indexeddb/auto"

const ACCOUNT_ID = "https://vault.example.test|user-1"
const data = {
  Profile: {},
  Ciphers: [{ Id: "login-1", Name: "2.encrypted-name|data|mac" }],
}

beforeEach(() => {
  fakeBrowser.reset()
  vi.resetModules()
})

it("reads nothing from storage when loaded, as in every frame the content script runs in", async () => {
  const get = vi.spyOn(fakeBrowser.storage.local, "get")
  await import("./account-store")
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(get).not.toHaveBeenCalled()
})

describe("stored sync", () => {
  it("keeps the synced data out of storage.local, whose changes reach every frame", async () => {
    const changes: unknown[] = []
    fakeBrowser.storage.local.onChanged.addListener((change) => {
      changes.push(change)
    })

    await saveSync(ACCOUNT_ID, { syncedAt: 1, revisionDate: 2, data })
    await saveSync(ACCOUNT_ID, { syncedAt: 3, revisionDate: 4, data })

    expect(changes).not.toHaveLength(0)
    expect(JSON.stringify(changes)).not.toContain("encrypted-name")
    expect(await loadSync(ACCOUNT_ID)).toMatchObject({
      syncedAt: 3,
      revisionDate: 4,
      data,
    })
  })

  it("moves a sync an earlier version kept in storage.local", async () => {
    const legacyKey = `bitwarden.sync.${ACCOUNT_ID}`
    await fakeBrowser.storage.local.set({
      [legacyKey]: { syncedAt: 1, revisionDate: 2, data },
      [`bitwarden.syncedAt.${ACCOUNT_ID}`]: 5,
    })

    expect(await loadSync(ACCOUNT_ID)).toMatchObject({
      syncedAt: 5,
      revisionDate: 2,
      data,
    })
    expect(await fakeBrowser.storage.local.get(legacyKey)).toEqual({})
    expect(await loadSync(ACCOUNT_ID)).toMatchObject({ syncedAt: 5, data })
  })

  it("ignores synced data once storage.local was cleared", async () => {
    await saveSync(ACCOUNT_ID, { syncedAt: 1, data })
    await fakeBrowser.storage.local.clear()

    expect(await loadSync(ACCOUNT_ID)).toBeNull()
  })

  it("removes the synced data with the account", async () => {
    await saveAccount({
      id: ACCOUNT_ID,
      userId: "user-1",
      email: "user-1@example.test",
      server: "https://vault.example.test",
      kdf: { type: KdfType.Pbkdf2Sha256, iterations: 5000 },
      salt: "",
      wrappedUserKey: "unused",
      encryptedRefreshToken: "unused",
    })
    await saveSync(ACCOUNT_ID, { syncedAt: 1, data })

    await removeAccount(ACCOUNT_ID)

    expect(await loadSync(ACCOUNT_ID)).toBeNull()
    expect(await loadPayload(ACCOUNT_ID)).toBeNull()
  })
})

describe("stored accounts", () => {
  it("leaves out an entry it cannot read and keeps the others", async () => {
    const account = {
      id: ACCOUNT_ID,
      userId: "user-1",
      email: "user-1@example.test",
      server: "https://vault.example.test",
      endpoints: { api: "https://api.example.test" },
      name: "Work",
      kdf: { type: KdfType.Argon2id, iterations: 3, memory: 64 },
      salt: "",
      wrappedUserKey: "wrapped",
      encryptedRefreshToken: "encrypted",
    }
    await fakeBrowser.storage.local.set({
      "bitwarden.accounts": [
        account,
        { ...account, id: "no-kdf", kdf: "argon2" },
        { ...account, id: "no-key", wrappedUserKey: undefined },
        "an account",
        null,
      ],
    })

    const { loadAccounts } = await import("./account-store")
    expect(await loadAccounts()).toEqual([account])
  })
})
