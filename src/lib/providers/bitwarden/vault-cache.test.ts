import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { diagnostics } from "@/lib/diagnostics"
import { MatchType, updateSettings } from "@/lib/settings"
import { loadSyncedAt, saveSync } from "./account-store"
import { BitwardenProvider } from "./bitwarden-provider"
import type { VaultCrypto } from "./crypto"
import { sdk, seedUnlockedAccount, testVaultCrypto } from "./test-sdk"

const SERVER = "https://vault.example.test"
const REVISION = 1_730_000_000_000

const userKey = sdk.make_user_key_aes256_cbc_hmac()
const enc = (text: string) => sdk.symmetric_encrypt_string(text, userKey)

function loginCipher(
  id: string,
  name: string,
  uri = `https://${id}.example.test`,
) {
  return {
    Id: id,
    Type: 1,
    Edit: true,
    Reprompt: 0,
    Name: enc(name),
    Login: {
      Username: enc(`${id}@example.test`),
      Password: enc("secret"),
      Uris: [{ Uri: enc(uri), Match: null }],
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

/**
 * A server holding `initial` that answers item requests as Bitwarden's does: with the item for a
 * change, and with no body for a move to the trash or a deletion. `partialReply` replaces the
 * answer to a change of folder or favorite.
 */
function itemServer(
  initial: Record<string, unknown>[],
  partialReply?: (cipher: Record<string, unknown>) => unknown,
) {
  let ciphers = [...initial]
  let syncs = 0
  function changeCipher(path: string, method: string, body: unknown) {
    const [, id, action] =
      path.match(/^\/api\/ciphers\/([^/]+)(?:\/(\w+))?$/) ?? []
    const index = ciphers.findIndex((cipher) => cipher.Id === id)
    const current = ciphers[index]
    if (!current) return new Response(null, { status: 404 })
    if (action === "partial") {
      const { favorite } = body as { favorite: boolean }
      ciphers[index] = { ...current, Favorite: favorite }
      return Response.json(partialReply?.(ciphers[index]) ?? ciphers[index])
    }
    if (action === "delete") {
      ciphers[index] = { ...current, DeletedDate: new Date().toISOString() }
      return new Response(null)
    }
    if (method === "DELETE") {
      ciphers = ciphers.filter((cipher) => cipher.Id !== id)
      return new Response(null)
    }
    return new Response(null, { status: 404 })
  }

  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET"
    const path = new URL(url).pathname
    const body: unknown =
      typeof init.body === "string" ? JSON.parse(init.body) : null
    if (path === "/api/sync") {
      syncs++
      return syncReply(ciphers)
    }
    if (path === "/api/accounts/revision-date") return new Response("null")
    if (path === "/api/ciphers" && method === "POST") {
      const created = { ...(body as Record<string, unknown>), id: "login-new" }
      ciphers.push(created)
      return Response.json(created)
    }
    return changeCipher(path, method, body)
  })
  vi.stubGlobal("fetch", fetchMock)
  return { syncs: () => syncs }
}

const twentyLogins = Array.from({ length: 20 }, (_, index) =>
  loginCipher(`login-${index}`, `Site ${index}`),
)

async function seedTwentyLogins() {
  return seedUnlockedAccount({
    server: SERVER,
    userId: "user-items",
    userKey,
    syncData: { Profile: {}, Folders: [], Ciphers: twentyLogins },
  })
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

/** The call that keeps the worker running, which the fake browser leaves out. */
const extensionCall = vi.fn(async () => ({}) as Browser.runtime.PlatformInfo)

beforeEach(() => {
  fakeBrowser.reset()
  extensionCall.mockClear()
  vi.spyOn(fakeBrowser.runtime, "getPlatformInfo").mockImplementation(
    extensionCall,
  )
})

afterEach(() => {
  diagnostics.setRecording(false)
  diagnostics.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("VaultCache sync", () => {
  it.each(["search", "lookup"])(
    "links a deferred refresh to its %s after the read returns",
    async (kind) => {
      const { vaultId, fetchMock } = await seedSyncedAtRevision()
      const reply = Promise.withResolvers<Response>()
      fetchMock.mockReturnValueOnce(reply.promise)
      const provider = new BitwardenProvider(async () => testVaultCrypto)
      diagnostics.setRecording(true)
      const trace = { id: 73, result: {} }
      if (kind === "search")
        await provider.search(vaultId, "private-query", trace)
      else
        await provider.logins(
          vaultId,
          new URL("https://login-1.example.test"),
          { trace },
        )
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())
      reply.resolve(new Response(String(REVISION)))
      await vi.waitFor(() => {
        const entries = diagnostics.snapshot.entries.toReversed()
        const [open, refresh] = entries
        expect(entries).toMatchObject([
          { parentId: 73, operation: "cache.open", status: "ok" },
          {
            parentId: open?.id,
            operation: "sync.refreshIfChanged",
            result: { refreshed: false },
            status: "ok",
          },
          {
            parentId: refresh?.id,
            operation: "session.refreshAccessToken",
            status: "ok",
          },
          {
            parentId: refresh?.id,
            operation: "vault.revisionDate",
            status: "ok",
          },
          {
            parentId: refresh?.id,
            operation: "sync.unchanged",
            level: "DEBUG",
          },
        ])
        expect(entries.every((entry) => entry.traceId === open?.traceId)).toBe(
          true,
        )
      })
      expect(JSON.stringify(diagnostics.snapshot)).not.toMatch(
        /private-query|example.test/,
      )
    },
  )

  it("marks cached data after a failed download and clears the warning on recovery", async () => {
    const { accountId, vaultId } = await seedTwentyLogins()
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    const [before] = await provider.vaults()
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Offline")
    })
    await expect(provider.sync(accountId)).rejects.toMatchObject({
      code: "network",
    })
    expect(await provider.vaults()).toMatchObject([
      { syncError: "network", syncVersion: before?.syncVersion },
    ])
    expect((await provider.allItems(vaultId)).logins).toHaveLength(20)
    itemServer(twentyLogins)
    await provider.sync(accountId)
    const [after] = await provider.vaults()
    expect(after?.syncError).toBeUndefined()
    expect(after?.syncVersion).not.toBe(before?.syncVersion)
  })

  it("keeps the worker running while a slow link brings the vault", async () => {
    const { accountId } = await seedUnlockedAccount({
      server: SERVER,
      userId: "user-slow-link",
      userKey,
    })
    const parts = JSON.stringify({ Profile: {}, Folders: [], Ciphers: [] })
      .match(/.{1,12}/g)
      ?.map((part) => new TextEncoder().encode(part))
    const slow = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await new Promise((resolve) => setTimeout(resolve, 15_000))
        const part = parts?.shift()
        if (part) controller.enqueue(part)
        else controller.close()
      },
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/sync")
          ? new Response(slow, {
              headers: { "Content-Type": "application/json" },
            })
          : new Response("null"),
      ),
    )
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    vi.useFakeTimers()
    const synced = provider.sync(accountId)
    await vi.advanceTimersByTimeAsync(45_000)
    expect(extensionCall).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(60_000)
    await synced
    extensionCall.mockClear()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(extensionCall).not.toHaveBeenCalled()
  })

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

  it("syncs again after a sync whose reply stopped arriving", async () => {
    const { accountId, vaultId } = await seedUnlockedAccount({
      server: SERVER,
      userId: "user-stall",
      userKey,
    })
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"Ciphers": ['))
      },
    })
    const fetchMock = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockImplementationOnce(
        async () =>
          new Response(stalled, {
            headers: { "Content-Type": "application/json" },
          }),
      )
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
    const syncRequests = fetchMock.mock.calls.filter(([url]) =>
      url.endsWith("/sync"),
    )
    expect(syncRequests).toHaveLength(2)
    const { logins } = await provider.allItems(vaultId)
    expect(logins.map((login) => login.id)).toEqual(["login-1"])
  })

  it("leaves out the full sync when the revision check cannot reach the server", async () => {
    const { accountId, vaultId, syncedAt, fetchMock } =
      await seedSyncedAtRevision()
    fetchMock.mockImplementation(async () => {
      throw new TypeError("Failed to fetch")
    })
    const provider = new BitwardenProvider(async () => testVaultCrypto)

    await provider.allItems(vaultId)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 50))

    const requested = fetchMock.mock.calls.map(([url]) => new URL(url).pathname)
    expect(requested).toEqual(["/api/accounts/revision-date"])
    expect(await loadSyncedAt(accountId)).toBe(syncedAt)
  })

  it("syncs all accounts at once, so a server that does not answer holds up no other", async () => {
    const slow = await seedUnlockedAccount({
      server: "https://slow.example.test",
      userId: "user-slow",
      userKey,
    })
    const fast = await seedUnlockedAccount({
      server: SERVER,
      userId: "user-fast",
      userKey,
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.startsWith("https://slow.example.test"))
          return unanswered(url, init)
        return url.endsWith("/sync")
          ? syncReply([loginCipher("login-1", "First")])
          : new Response("null")
      }),
    )
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })

    const syncedAll = provider.syncAll().catch((error: unknown) => error)

    await vi.waitFor(async () => {
      expect(await loadSyncedAt(fast.accountId)).not.toBeNull()
    })
    expect(await loadSyncedAt(slow.accountId)).toBeNull()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await syncedAll).toMatchObject({ code: "network" })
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

describe("VaultCache after a change of one item", () => {
  it("shows the change without downloading the vault, decrypting only that item", async () => {
    const { vaultId } = await seedTwentyLogins()
    const server = itemServer(twentyLogins)
    const counted = countingCrypto()
    const provider = new BitwardenProvider(async () => counted.vaultCrypto)
    await provider.allItems(vaultId)
    const decryptedForVault = counted.decrypted()

    await provider.setFavorite(vaultId, "login-3", true)
    const { logins } = await provider.allItems(vaultId)

    expect(logins.find((login) => login.id === "login-3")?.favorite).toBe(true)
    expect(server.syncs()).toBe(0)
    expect(counted.decrypted() - decryptedForVault).toBe(
      decryptedForVault / twentyLogins.length,
    )
  })

  it("moves an item to the trash and deletes it for good without a sync", async () => {
    const { vaultId } = await seedTwentyLogins()
    const server = itemServer(twentyLogins)
    const provider = new BitwardenProvider(async () => testVaultCrypto)

    await provider.remove(vaultId, "login-1")
    const afterTrash = await provider.allItems(vaultId)
    expect(afterTrash.logins.map((login) => login.id)).not.toContain("login-1")
    expect(afterTrash.trashed).toMatchObject([{ id: "login-1" }])

    await provider.purge(vaultId, "login-1")
    expect((await provider.allItems(vaultId)).trashed).toEqual([])
    expect(server.syncs()).toBe(0)
  })

  it("lists a new login without a sync", async () => {
    const { vaultId } = await seedTwentyLogins()
    const server = itemServer(twentyLogins)
    const provider = new BitwardenProvider(async () => testVaultCrypto)

    await provider.save(vaultId, {
      url: new URL("https://new-site.example.org/login"),
      username: "new-user",
      password: "new-password",
    })

    const logins = await provider.logins(
      vaultId,
      new URL("https://new-site.example.org/"),
    )
    expect(logins).toMatchObject([{ id: "login-new", username: "new-user" }])
    expect(server.syncs()).toBe(0)
  })

  it("answers a change made while a sync downloads, and the sync keeps the change", async () => {
    const { accountId, vaultId } = await seedTwentyLogins()
    const server = itemServer(twentyLogins)
    const answer = globalThis.fetch
    const released = Promise.withResolvers<void>()
    let downloadStarted = false
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (downloadStarted || !url.endsWith("/api/sync"))
        return answer(url, init)
      downloadStarted = true
      // The items as they were when this download began, before the change.
      const before = syncReply(twentyLogins)
      await released.promise
      return before
    })
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    await provider.allItems(vaultId)

    const synced = provider.sync(accountId)
    await vi.waitFor(() => expect(downloadStarted).toBe(true))
    let changed = false
    const change = provider.setFavorite(vaultId, "login-3", true).then(() => {
      changed = true
    })
    await vi.waitFor(() => expect(changed).toBe(true))
    released.resolve()
    await Promise.all([synced, change])

    const { logins } = await provider.allItems(vaultId)
    expect(logins.find((login) => login.id === "login-3")?.favorite).toBe(true)
    expect(server.syncs()).toBe(1)
  })

  it("syncs when the server's answer does not hold the item", async () => {
    const { vaultId } = await seedTwentyLogins()
    const server = itemServer(twentyLogins, () => ({}))
    const provider = new BitwardenProvider(async () => testVaultCrypto)

    await provider.setFavorite(vaultId, "login-3", true)

    const { logins } = await provider.allItems(vaultId)
    expect(logins.find((login) => login.id === "login-3")?.favorite).toBe(true)
    expect(server.syncs()).toBe(1)
  })
})

describe("VaultCache answering a page with no decrypted vault in memory", () => {
  it("shows the matched saved host on cold and cached reads without changing the item", async () => {
    const login = loginCipher("work", "Work", "https://unrelated.test")
    login.Login.Uris.push({ Uri: enc("https://a.example.com"), Match: null })
    const { vaultId } = await seedUnlockedAccount({
      userId: "user-multiple-sites",
      userKey,
      syncData: { Profile: {}, Folders: [], Ciphers: [login] },
    })
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    const page = new URL("https://accounts.example.com/")
    const expected = [
      expect.objectContaining({ id: "work", host: "a.example.com" }),
    ]
    expect(await provider.logins(vaultId, page)).toEqual(expected)
    expect((await provider.allItems(vaultId)).logins[0]?.host).toBe(
      "unrelated.test",
    )
    expect(await provider.logins(vaultId, page)).toEqual(expected)
    expect((await provider.allItems(vaultId)).logins[0]?.host).toBe(
      "unrelated.test",
    )
  })

  it("counts only the successful first match for each login, on cold and cached reads", async () => {
    await updateSettings({
      defaultMatch: MatchType.Host,
      equivalentDomains: [["other.test", "alias.test"]],
    })
    const page = new URL("https://shop.example.test/login")
    const saved = (uri: string, match: MatchType | null) => ({
      Uri: enc(uri),
      Match: match,
    })
    const login = (id: string, ...uris: ReturnType<typeof saved>[]) => {
      const cipher = loginCipher(id, "Synthetic")
      return { ...cipher, Login: { ...cipher.Login, Uris: uris } }
    }
    const ciphers = [
      login("domain", saved("https://equivalent.test", MatchType.Domain)),
      login(
        "host",
        saved("https://shop.example.test:9443/", null),
        saved("https://shop.example.test/", null),
        saved(page.href, MatchType.Exact),
      ),
      login(
        "prefix",
        saved("https://shop.example.test/log", MatchType.StartsWith),
      ),
      login("exact", saved(page.href, MatchType.Exact)),
      login(
        "regex",
        saved(
          "^https://shop[.]example[.]test/login$",
          MatchType.RegularExpression,
        ),
      ),
      login("unused", saved(page.href, MatchType.Never)),
      login("no-address"),
      login("different-port", saved("https://shop.example.test:8443/", null)),
      {
        ...login("broken", saved(page.href, MatchType.Exact)),
        Name: "unreadable",
      },
    ]
    const { vaultId } = await seedUnlockedAccount({
      userKey,
      userId: "test-match-counts",
      syncData: {
        Profile: {},
        Ciphers: ciphers,
        Domains: { EquivalentDomains: [["example.test", "equivalent.test"]] },
      },
    })
    const crypto = countingCrypto()
    const provider = new BitwardenProvider(async () => crypto.vaultCrypto)
    const cold = { id: 1, result: {} }
    const matches = await provider.logins(vaultId, page, {
      passive: true,
      trace: cold,
    })
    expect(matches.map(({ id }) => id)).toEqual([
      "domain",
      "host",
      "prefix",
      "exact",
      "regex",
    ])
    const counts = {
      defaultMatch: MatchType.Host,
      equivalentGroups: 2,
      domainMatches: 1,
      portMismatches: 1,
      noAddresses: 1,
      disabledLogins: 1,
      hostMatches: 1,
      prefixMatches: 1,
      exactMatches: 1,
      regexMatches: 1,
    }
    expect(cold.result).toStrictEqual({
      ...counts,
      cacheHit: false,
      candidates: 9,
      unreadable: 1,
    })
    const baseline = countingCrypto()
    const untraced = new BitwardenProvider(async () => baseline.vaultCrypto)
    expect(await untraced.logins(vaultId, page, { passive: true })).toEqual(
      matches,
    )
    expect(crypto.decrypted()).toBe(baseline.decrypted())
    await provider.allItems(vaultId)
    const before = crypto.decrypted()
    const warm = { id: 2, result: {} }
    expect(await provider.logins(vaultId, page, { trace: warm })).toEqual(
      matches,
    )
    expect(crypto.decrypted()).toBe(before)
    expect(warm.result).toStrictEqual({
      ...counts,
      cacheHit: true,
      candidates: 8,
      cachedUnreadable: 1,
    })
  })

  /** Twenty logins, each for a site of its own, and how many strings the whole vault decrypts. */
  async function seedSites() {
    const sites = Array.from({ length: 20 }, (_, index) =>
      loginCipher(
        `login-${index}`,
        `Site ${index}`,
        `https://site-${index}.test`,
      ),
    )
    const { vaultId } = await seedUnlockedAccount({
      server: SERVER,
      userId: "user-sites",
      userKey,
      syncData: { Profile: {}, Folders: [], Ciphers: sites },
    })
    itemServer(sites)
    const warm = countingCrypto()
    await new BitwardenProvider(async () => warm.vaultCrypto).allItems(vaultId)
    return { sites, vaultId, decryptedForVault: warm.decrypted() }
  }

  it("decrypts addresses first and the rest of the vault once after answering", async () => {
    const { sites, vaultId, decryptedForVault } = await seedSites()
    const decryptedPerLogin = decryptedForVault / sites.length
    const cold = countingCrypto()
    const provider = new BitwardenProvider(async () => cold.vaultCrypto)

    const logins = await provider.logins(
      vaultId,
      new URL("https://site-7.test/"),
    )

    expect(logins.map((login) => login.id)).toEqual(["login-7"])
    // Each login has one saved address.
    expect(cold.decrypted()).toBe(sites.length + decryptedPerLogin)
    const decryptedForAnswer = cold.decrypted()
    await vi.waitFor(() => {
      expect(cold.decrypted()).toBe(decryptedForAnswer + decryptedForVault)
    })
    await provider.allItems(vaultId)
    expect(cold.decrypted()).toBe(decryptedForAnswer + decryptedForVault)
  })

  it("decrypts the rest of the vault once when two pages ask at the same time", async () => {
    const { vaultId, decryptedForVault } = await seedSites()
    const cold = countingCrypto()
    const provider = new BitwardenProvider(async () => cold.vaultCrypto)
    // IndexedDB answers in tasks of its own, so without this the first answer's decryption of the
    // vault, which waits for a timer, could start before the second page is answered.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })

    await Promise.all(
      ["https://site-3.test/", "https://site-7.test/"].map((page) =>
        provider.logins(vaultId, new URL(page)),
      ),
    )

    const decryptedForAnswers = cold.decrypted()
    await vi.runAllTimersAsync()
    vi.useRealTimers()
    await vi.waitFor(() => {
      expect(cold.decrypted()).toBe(decryptedForAnswers + decryptedForVault)
    })
    await provider.allItems(vaultId)
    expect(cold.decrypted()).toBe(decryptedForAnswers + decryptedForVault)
  })

  it("leaves the rest of the vault encrypted after a passive read, as the toolbar's", async () => {
    const { sites, vaultId, decryptedForVault } = await seedSites()
    const cold = countingCrypto()
    const provider = new BitwardenProvider(async () => cold.vaultCrypto)
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })

    const logins = await provider.logins(
      vaultId,
      new URL("https://site-7.test/"),
      { passive: true },
    )
    await vi.runAllTimersAsync()
    vi.useRealTimers()

    expect(logins.map((login) => login.id)).toEqual(["login-7"])
    const decryptedForAnswer = cold.decrypted()
    expect(decryptedForAnswer).toBe(
      sites.length + decryptedForVault / sites.length,
    )
    await provider.allItems(vaultId)
    expect(cold.decrypted()).toBe(decryptedForAnswer + decryptedForVault)
  })

  it("decrypts the rest of the vault once a second passive read asks for the same data", async () => {
    const { vaultId, decryptedForVault } = await seedSites()
    const cold = countingCrypto()
    const provider = new BitwardenProvider(async () => cold.vaultCrypto)
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })

    for (const page of ["https://site-3.test/", "https://site-7.test/"]) {
      await provider.logins(vaultId, new URL(page), { passive: true })
      await vi.runAllTimersAsync()
    }
    vi.useRealTimers()

    const decryptedForReads = cold.decrypted()
    await provider.logins(vaultId, new URL("https://site-9.test/"), {
      passive: true,
    })
    await provider.allItems(vaultId)
    expect(cold.decrypted()).toBe(decryptedForReads)
    expect(decryptedForReads).toBeGreaterThan(decryptedForVault)
  })
})

it("links a change, its API request and the local cache update without recording the item", async () => {
  const { vaultId } = await seedTwentyLogins()
  const server = itemServer(twentyLogins)
  const provider = new BitwardenProvider(async () => testVaultCrypto)
  diagnostics.setRecording(true)
  await provider.setFavorite(vaultId, "login-3", true, 85)
  const entries = diagnostics.snapshot.entries.toReversed()
  const [, write] = entries
  expect(entries).toMatchObject([
    { operation: "cache.open", parentId: 85, result: { cacheHit: false } },
    { operation: "account.write", parentId: 85, status: "ok" },
    { operation: "session.refreshAccessToken", parentId: write?.id },
    {
      operation: "cipher.partial",
      parentId: write?.id,
      traceId: write?.traceId,
    },
    {
      operation: "sync.applyChange",
      parentId: write?.id,
      traceId: write?.traceId,
    },
  ])
  expect(server.syncs()).toBe(0)
  expect(JSON.stringify(entries)).not.toMatch(
    /login-3|example\.test|user-items|secret|Site 3/,
  )
})
