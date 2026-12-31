import { afterEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { diagnostics } from "@/lib/diagnostics"
import {
  loadSession,
  saveSession,
} from "@/lib/providers/bitwarden/account-store"
import { BitwardenProvider } from "@/lib/providers/bitwarden/bitwarden-provider"
import {
  seedUnlockedAccount,
  testVaultCrypto,
} from "@/lib/providers/bitwarden/test-sdk"
import { expectErrorCode } from "@/lib/test-support"
import { Providers } from "../providers"
import { bitwardenHandlers } from "./bitwarden"
import { popupItemHandlers } from "./popup-items"

afterEach(() => {
  vi.unstubAllGlobals()
  fakeBrowser.reset()
  diagnostics.setRecording(false)
  diagnostics.configure("TRACE")
  diagnostics.clear()
})

it("keeps each HTTP sync with its initiating request when Sync all joins an account already in flight", async () => {
  const slow = await seedUnlockedAccount({
    server: "https://slow.example.test",
    userId: "fixture-slow",
    userKey: new Uint8Array(64),
  })
  const fast = await seedUnlockedAccount({
    server: "https://fast.example.test",
    userId: "fixture-fast",
    userKey: new Uint8Array(64),
  })
  const first = Promise.withResolvers<Response>()
  const syncReply = () => Response.json({ Ciphers: [], Profile: {} })
  const request = vi.fn(async (url: string, _init: RequestInit) => {
    if (url.endsWith("/accounts/revision-date")) return new Response("null")
    if (url.startsWith("https://slow.example.test")) return first.promise
    return syncReply()
  })
  vi.stubGlobal("fetch", request)
  const bitwarden = new BitwardenProvider(async () => testVaultCrypto)
  const providers = new Providers([bitwarden])
  diagnostics.setRecording(true)
  const single = bitwardenHandlers(bitwarden, providers)[
    "bitwarden.sync"
  ].handle({ accountId: slow.accountId }, { kind: "options", activityId: 101 })
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())
  const all = popupItemHandlers(providers)["popup.syncAll"].handle(null, {
    kind: "popup",
    activityId: 202,
  })
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3))
  first.resolve(syncReply())
  await Promise.all([single, all])
  expect(request).toHaveBeenCalledTimes(4)
  // A later automatic sync has no caller and must never inherit an earlier activity.
  await bitwarden.sync(fast.accountId)
  for (const [, init] of request.mock.calls) {
    expect(init).not.toHaveProperty("parentId")
    expect(init.body).toBeUndefined()
    expect(new Headers(init.headers).has("parentId")).toBe(false)
  }

  const entries = diagnostics.snapshot.entries.toReversed()
  const allAccounts = entries.find(
    (entry) => entry.operation === "account.syncAll",
  )
  expect(allAccounts).toMatchObject({ parentId: 202, status: "ok" })
  const downloads = entries.filter((entry) => entry.operation === "sync.fetch")
  expect(downloads.map((entry) => entry.parentId)).toEqual([
    101,
    allAccounts?.id,
    undefined,
  ])
  const [slowDownload, fastDownload, automatic] = downloads
  expect(new Set(downloads.map((entry) => entry.traceId)).size).toBe(3)
  expect(
    entries
      .filter((entry) => entry.channel === "http")
      .map(({ operation, parentId }) => [operation, parentId]),
  ).toStrictEqual([
    ["vault.sync", slowDownload?.id],
    ["vault.sync", fastDownload?.id],
    ["vault.revisionDate", fastDownload?.id],
    ["vault.revisionDate", slowDownload?.id],
    ["vault.sync", automatic?.id],
    ["vault.revisionDate", automatic?.id],
  ])
  expect(entries).toContainEqual(
    expect.objectContaining({
      operation: "sync.joined",
      level: "DEBUG",
      parentId: allAccounts?.id,
      traceId: fastDownload?.traceId,
    }),
  )
  expect(JSON.stringify(entries)).not.toMatch(
    /example\.test|fixture|token|Ciphers/,
  )
})

it("links a cold search, token refresh and first sync without exporting request inputs", async () => {
  const { accountId, vaultId } = await seedUnlockedAccount({
    userId: "fixture-search",
    userKey: new Uint8Array(64),
  })
  const session = await loadSession(accountId)
  if (!session) throw new Error("Missing fixture session")
  await saveSession(accountId, { ...session, accessTokenExpiresAt: 0 })
  const fetchMock = vi.fn(async (url: string, _init: RequestInit) => {
    if (url.endsWith("/connect/token"))
      return Response.json({ access_token: "fixture-token", expires_in: 3600 })
    if (url.endsWith("/accounts/revision-date")) return new Response("null")
    return Response.json({ Ciphers: [], Profile: {} })
  })
  vi.stubGlobal("fetch", fetchMock)
  const providers = new Providers([
    new BitwardenProvider(async () => testVaultCrypto),
  ])
  diagnostics.setRecording(true)
  await providers.search("fixture-query", vaultId, 101)
  const [search, ...requests] = diagnostics.snapshot.entries.toReversed()
  expect(search).toMatchObject({
    parentId: 101,
    operation: "vault.search",
    status: "ok",
  })
  const [cache, download, sessionCheck] = requests
  expect(
    requests.map(({ operation, parentId }) => [operation, parentId]),
  ).toEqual([
    ["cache.open", search?.id],
    ["sync.fetch", cache?.id],
    ["session.refreshAccessToken", download?.id],
    ["identity.token", sessionCheck?.id],
    ["vault.sync", download?.id],
    ["vault.revisionDate", download?.id],
  ])
  expect(cache?.result).toEqual({ cacheHit: false })
  expect(requests.every((entry) => entry.traceId === search?.traceId)).toBe(
    true,
  )
  expect(JSON.stringify(diagnostics.snapshot)).not.toMatch(
    /fixture-|example\.test|refresh_token/,
  )
  for (const [, init] of fetchMock.mock.calls) {
    expect(init).not.toHaveProperty("parentId")
    expect(String(init.body)).not.toContain("parentId")
    expect(new Headers(init.headers).has("parentId")).toBe(false)
  }
})

it.each(["TRACE", "INFO"] as const)(
  "keeps a failed sign-in under its own request at %s and never sends trace fields",
  async (level) => {
    const request = vi.fn(
      async (_url: string, _init: RequestInit): Promise<Response> => {
        throw new TypeError("private-response")
      },
    )
    vi.stubGlobal("fetch", request)
    const bw = new BitwardenProvider(async () => testVaultCrypto)
    const providers = new Providers([bw])
    diagnostics.configure(level)
    diagnostics.setRecording(true)

    await expectErrorCode(
      bitwardenHandlers(bw, providers)["bitwarden.signIn"].handle(
        {
          server: "https://vault.example.test",
          email: "private-user@example.test",
          password: "private-master",
        },
        { kind: "options", activityId: 321 },
      ),
      "network",
    )
    const entries = diagnostics.snapshot.entries
    const [http, login] = entries
    expect(entries).toHaveLength(level === "TRACE" ? 2 : 1)
    if (level === "TRACE") {
      expect(login).toMatchObject({
        operation: "auth.signIn",
        parentId: 321,
        error: "network",
        status: "error",
      })
      expect(http?.traceId).toBe(login?.traceId)
    }
    expect(http).toMatchObject({
      operation: "identity.prelogin",
      parentId: login?.id ?? 321,
      status: "error",
    })
    expect(request).toHaveBeenCalledOnce()
    const init = request.mock.calls[0]?.[1]
    if (!init) throw new Error("Missing prelogin request")
    expect(init).not.toHaveProperty("parentId")
    expect(JSON.parse(String(init.body))).toEqual({
      email: "private-user@example.test",
    })
    expect(Array.from(new Headers(init.headers).keys()).join()).not.toMatch(
      /trace|parent/i,
    )
    expect(JSON.stringify(entries)).not.toMatch(/private-|example\.test/)
  },
)
