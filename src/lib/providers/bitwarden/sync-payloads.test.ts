import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { BitwardenProvider } from "./bitwarden-provider"
import { sdk, seedUnlockedAccount, testVaultCrypto } from "./test-sdk"

const userKey = sdk.make_user_key_aes256_cbc_hmac()
const encrypt = (text: string) => sdk.symmetric_encrypt_string(text, userKey)

const syncData = {
  Profile: {},
  Folders: [],
  Ciphers: [
    {
      Id: "login-1",
      Type: 1,
      Edit: true,
      Reprompt: 0,
      Name: encrypt("First"),
      Login: {
        Username: encrypt("first@example.test"),
        Password: encrypt("secret"),
        Uris: [{ Uri: encrypt("https://first.example.test"), Match: null }],
      },
    },
  ],
}

/** An IndexedDB whose databases fail to open, as Chrome's does when the profile's store is damaged. */
const unopenableIndexedDB = {
  open() {
    const request = {
      result: undefined,
      error: null as DOMException | null,
      onsuccess: null,
      onupgradeneeded: null,
      onerror: null as (() => void) | null,
    }
    setTimeout(() => {
      request.error = new DOMException(
        "Internal error opening backing store for indexedDB.open.",
        "UnknownError",
      )
      request.onerror?.()
    })
    return request
  },
}

/**
 * A service worker started anew, with storage.local as the last one left it, in which IndexedDB
 * cannot be opened.
 */
async function restartWithoutIndexedDB(): Promise<{
  provider: BitwardenProvider
  newProvider: () => BitwardenProvider
}> {
  vi.stubGlobal("indexedDB", unopenableIndexedDB)
  vi.resetModules()
  const restarted = await import("./bitwarden-provider")
  const newProvider = () =>
    new restarted.BitwardenProvider(async () => testVaultCrypto)
  return { provider: newProvider(), newProvider }
}

/** A server that answers each sync with `syncData`. */
function syncingServer(): { syncs: () => number } {
  let syncs = 0
  const fetchMock = vi.fn(async (url: string) => {
    if (!url.endsWith("/sync")) return new Response("null")
    syncs++
    return Response.json(syncData)
  })
  vi.stubGlobal("fetch", fetchMock)
  return { syncs: () => syncs }
}

beforeEach(() => {
  fakeBrowser.reset()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("synced data while IndexedDB cannot be opened", () => {
  it("lists an unlocked account's items from a fresh sync, held for the rest of the worker's life", async () => {
    const { vaultId } = await seedUnlockedAccount({
      userId: "user-online",
      userKey,
      syncData,
    })
    const { provider, newProvider } = await restartWithoutIndexedDB()
    const server = syncingServer()

    const { logins } = await provider.allItems(vaultId)
    const again = await newProvider().allItems(vaultId)

    expect(logins.map((login) => login.id)).toEqual(["login-1"])
    expect(again.logins.map((login) => login.id)).toEqual(["login-1"])
    expect(server.syncs()).toBe(1)
  })

  it("fails as not reaching the server when the server cannot be reached either", async () => {
    const { vaultId } = await seedUnlockedAccount({
      userId: "user-offline",
      userKey,
      syncData,
    })
    const { provider } = await restartWithoutIndexedDB()
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch")
      }),
    )

    await expect(provider.allItems(vaultId)).rejects.toMatchObject({
      code: "network",
    })
  })

  it("signs an account out", async () => {
    const { accountId } = await seedUnlockedAccount({
      userId: "user-sign-out",
      userKey,
      syncData,
    })
    const { provider } = await restartWithoutIndexedDB()

    await provider.signOut(accountId)

    expect(await provider.accounts()).toEqual([])
  })
})
