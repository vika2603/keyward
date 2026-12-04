import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  ACCOUNTS_KEY,
  loadSync,
  removeAccount,
  saveAccount,
  saveSync,
} from "./account-store"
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

describe("one-item changes of the stored sync", () => {
  /** A change of the stored data that sets `key`. */
  const setting = (key: string) => (stored: Record<string, unknown>) => ({
    data: { ...stored, [key]: true },
  })

  /** The store as a service worker started anew finds it, with nothing held in memory. */
  async function restartedStore() {
    vi.resetModules()
    return import("./account-store")
  }

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("writes changes in quick succession once, and reads them before the write", async () => {
    const store = await import("./account-store")
    await store.saveSync(ACCOUNT_ID, { syncedAt: 1, data })
    const put = vi.spyOn(IDBObjectStore.prototype, "put")
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })

    await store.updateSync(ACCOUNT_ID, setting("first"))
    await store.updateSync(ACCOUNT_ID, setting("second"))
    const changed = { ...data, first: true, second: true }
    expect((await store.loadSync(ACCOUNT_ID))?.data).toEqual(changed)
    await vi.runAllTimersAsync()
    // Queued behind the write, so it settles once the write has.
    await store.loadSync(ACCOUNT_ID)

    expect(put).toHaveBeenCalledOnce()
    const restarted = await restartedStore()
    expect((await restarted.loadSync(ACCOUNT_ID))?.data).toEqual(changed)
  })

  it("keeps a full sync that comes before the write", async () => {
    const store = await import("./account-store")
    await store.saveSync(ACCOUNT_ID, { syncedAt: 1, data })
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })

    await store.updateSync(ACCOUNT_ID, setting("changed"))
    const synced = { ...data, Ciphers: [] }
    await store.saveSync(ACCOUNT_ID, { syncedAt: 2, data: synced })
    await vi.runAllTimersAsync()
    await store.loadSync(ACCOUNT_ID)

    expect((await store.loadSync(ACCOUNT_ID))?.data).toEqual(synced)
    const restarted = await restartedStore()
    expect((await restarted.loadSync(ACCOUNT_ID))?.data).toEqual(synced)
  })

  it("leaves the earlier sync readable when the worker stops before the write", async () => {
    const store = await import("./account-store")
    await store.saveSync(ACCOUNT_ID, { syncedAt: 1, data })
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })

    await store.updateSync(ACCOUNT_ID, setting("changed"))
    const restarted = await restartedStore()

    expect(await restarted.loadSync(ACCOUNT_ID)).toMatchObject({
      syncedAt: 1,
      data,
    })
  })

  it("writes nothing for an account removed before the write", async () => {
    const store = await import("./account-store")
    await store.saveSync(ACCOUNT_ID, { syncedAt: 1, data })
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })

    await store.updateSync(ACCOUNT_ID, setting("changed"))
    await store.removeAccount(ACCOUNT_ID)
    await vi.runAllTimersAsync()
    await store.loadSync(ACCOUNT_ID)

    expect(await fakeBrowser.storage.local.get(null)).toEqual({
      [ACCOUNTS_KEY]: [],
    })
    const restarted = await restartedStore()
    expect(await restarted.loadSync(ACCOUNT_ID)).toBeNull()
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
