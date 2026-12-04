import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { loadSyncedAt, saveSync } from "./account-store"
import { BitwardenProvider } from "./bitwarden-provider"
import type { VaultCrypto } from "./crypto"
import { sdk, seedUnlockedAccount, testVaultCrypto } from "./test-sdk"

const SERVER = "https://vault.example.test"
const REVISION = 1_730_000_000_000

const userKey = sdk.make_user_key_aes256_cbc_hmac()
const enc = (text: string) => sdk.symmetric_encrypt_string(text, userKey)

function loginCipher(id: string, name: string) {
  return {
    Id: id,
    Type: 1,
    Edit: true,
    Reprompt: 0,
    Name: enc(name),
    Login: {
      Username: enc(`${id}@example.test`),
      Password: enc("secret"),
      Uris: [{ Uri: enc(`https://${id}.example.test`), Match: null }],
    },
  }
}

function syncReply(ciphers: Record<string, unknown>[]): Response {
  return Response.json({ Profile: {}, Folders: [], Ciphers: ciphers })
}

/** A fetch that never answers, failing only when its request is aborted, as the browser's does. */
function unanswered(_url: string, init: RequestInit = {}): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(init.signal?.reason))
  })
}

/** The test SDK, counting the strings it decrypts. */
function countingCrypto(): {
  vaultCrypto: VaultCrypto
  decrypted: () => number
} {
  let count = 0
  return {
    vaultCrypto: {
      ...testVaultCrypto,
      decryptString: (encrypted, key) => {
        count++
        return testVaultCrypto.decryptString(encrypted, key)
      },
    },
    decrypted: () => count,
  }
}

/** An account whose data was synced ten minutes ago at `REVISION`, on a server still at it. */
async function seedSyncedAtRevision() {
  const seeded = await seedUnlockedAccount({
    server: SERVER,
    userId: "user-revision",
    userKey,
  })
  const syncedAt = Date.now() - 10 * 60_000
  await saveSync(seeded.accountId, {
    syncedAt,
    revisionDate: REVISION,
    data: { Profile: {}, Ciphers: [loginCipher("login-1", "First")] },
  })
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith("/accounts/revision-date"))
      return new Response(String(REVISION))
    return syncReply([])
  })
  vi.stubGlobal("fetch", fetchMock)
  return { ...seeded, syncedAt, fetchMock }
}

/** Waits for the check that data older than a few minutes starts when it is used. */
async function untilChecked(
  accountId: string,
  syncedAt: number,
): Promise<void> {
  await vi.waitFor(async () => {
    expect(await loadSyncedAt(accountId)).toBeGreaterThan(syncedAt)
  })
}

beforeEach(() => {
  fakeBrowser.reset()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("VaultCache sync", () => {
  it("syncs again after a sync whose server did not answer", async () => {
    const { accountId, vaultId } = await seedUnlockedAccount({
      server: SERVER,
      userId: "user-timeout",
      userKey,
    })
    const fetchMock = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockImplementationOnce(unanswered)
      .mockImplementation(async (url) =>
        url.endsWith("/sync")
          ? syncReply([loginCipher("login-1", "First")])
          : new Response("null"),
      )
    vi.stubGlobal("fetch", fetchMock)
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    vi.useFakeTimers()

    const first = provider.sync(accountId).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await first).toMatchObject({ code: "network" })

    vi.useRealTimers()
    await provider.sync(accountId)
    const { logins } = await provider.allItems(vaultId)
    expect(logins.map((login) => login.id)).toEqual(["login-1"])
  })

  it("keeps the stored data and notes the check when the revision is unchanged", async () => {
    const { accountId, vaultId, syncedAt, fetchMock } =
      await seedSyncedAtRevision()
    const changedKeys: string[] = []
    fakeBrowser.storage.local.onChanged.addListener((changes) => {
      changedKeys.push(...Object.keys(changes))
    })
    const provider = new BitwardenProvider(async () => testVaultCrypto)

    await provider.allItems(vaultId)
    await untilChecked(accountId, syncedAt)

    expect(changedKeys).toEqual([`bitwarden.syncedAt.${accountId}`])
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith("/sync"))).toBe(
      false,
    )
  })

  it("decrypts once after a restart that follows an unchanged check", async () => {
    const { accountId, vaultId, syncedAt } = await seedSyncedAtRevision()
    await new BitwardenProvider(async () => testVaultCrypto).allItems(vaultId)
    await untilChecked(accountId, syncedAt)

    const restarted = countingCrypto()
    const provider = new BitwardenProvider(async () => restarted.vaultCrypto)
    await provider.allItems(vaultId)
    const decryptedFirst = restarted.decrypted()
    await provider.allItems(vaultId)

    expect(decryptedFirst).toBeGreaterThan(0)
    expect(restarted.decrypted()).toBe(decryptedFirst)
  })
})
