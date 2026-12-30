import { expect, it, vi } from "vitest"
import { Diagnostics } from "@/lib/diagnostics"
import { type LoginSummary, VaultError } from "@/lib/providers/types"
import { MatchTrace, SearchTrace } from "./match-trace"
import { accountVault, fakeProviders } from "./test-support"

const page = new URL(
  "https://private-user:private-password@example.test:8443/forms/login?private-query#private-fragment",
)
function setup(recording = true) {
  const journal = new Diagnostics()
  journal.setRecording(recording)
  const trace = new MatchTrace(journal, page, undefined, 81)
  const { providers } = fakeProviders([{ info: accountVault }])
  const provider = providers.providerOf(accountVault.id)
  const logins = vi.spyOn(provider, "logins")
  return { journal, trace, provider, logins }
}

it("keeps overlapping lookups independent and limits local labels to active results", async () => {
  const { journal, trace, provider, logins } = setup()
  const pending = Promise.withResolvers<LoginSummary[]>()
  const rows = Array.from({ length: 27 }, (_, index) => ({
    id: `private-item-${index}`,
    title: "private-title",
    username: "u".repeat(300),
    host: "h".repeat(300),
  }))
  logins
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce([
      { id: "private-id", username: "private-user", title: "private-title" },
    ])
  const first = trace.lookup(provider, "private-one", page)
  const second = trace.lookup(provider, "private-two", page, {
    passive: true,
    withoutCodes: true,
  })
  const active = logins.mock.calls[0]?.[2]?.trace
  const passive = logins.mock.calls[1]?.[2]?.trace
  if (!active || !passive) throw new Error("Missing lookup context")
  expect(active.id).not.toBe(passive.id)
  active.result.candidates = 30
  passive.result.candidates = 3
  await second
  expect(journal.snapshot.entries.map((entry) => entry.status)).toEqual([
    "ok",
    "pending",
    "pending",
  ])
  pending.resolve(rows)
  await expect(first).resolves.toBe(rows)
  trace.finish([{ ...accountVault, logins: rows }])
  const [later, earlier, parent] = journal.snapshot.entries
  expect(parent).toMatchObject({
    operation: "vault.match",
    parentId: 81,
    status: "ok",
  })
  expect(later).toMatchObject({
    id: passive.id,
    parentId: parent?.id,
    result: { candidates: 3, matches: 1 },
  })
  expect(later).not.toHaveProperty("matchedLogins")
  expect(earlier).toMatchObject({
    id: active.id,
    parentId: parent?.id,
    operation: "vault.lookup",
    durationMs: expect.any(Number),
    result: { candidates: 30, matches: 27 },
  })
  for (const row of [parent, earlier, later]) {
    expect(row?.host).toBe("example.test")
    expect(row?.params?.url).toBe("https://example.test:8443/forms/login")
  }
  expect(logins.mock.calls[0]?.[1]).toBe(page)
  expect(page.search).toBe("?private-query")
  expect(earlier?.matchedLogins).toHaveLength(25)
  expect(earlier?.matchedLogins?.[0]).toEqual({
    username: "u".repeat(256),
    host: "h".repeat(255),
  })
  expect(JSON.stringify(journal.snapshot)).not.toContain("private-")
})

it("returns the original failure and records only its code and accumulated counts", async () => {
  const { journal, trace, provider, logins } = setup()
  const failure = new VaultError("private-reason", "network")
  logins.mockImplementationOnce((_vault, _page, options) => {
    if (options?.trace) options.trace.result.candidates = 9
    throw failure
  })
  await expect(trace.lookup(provider, "private-vault", page)).rejects.toBe(
    failure,
  )
  expect(journal.snapshot.entries).toMatchObject([
    {
      status: "error",
      error: "network",
      result: { candidates: 9 },
      durationMs: expect.any(Number),
    },
    { status: "pending" },
  ])
  expect(JSON.stringify(journal.snapshot)).not.toContain("private-")
})

it("forwards the original options with no trace when recording is off", async () => {
  const { journal, trace, provider, logins } = setup(false)
  const options = { passive: true }
  await trace.lookup(provider, "fixture", page, options)
  expect(logins).toHaveBeenCalledExactlyOnceWith("fixture", page, options)
  expect(logins.mock.calls[0]?.[2]).toBe(options)
  expect(journal.snapshot.entries).toEqual([])
})

it("keeps each provider search independent and reports only totals or the stable failure code", async () => {
  const journal = new Diagnostics()
  const trace = new SearchTrace(journal, 90)
  const { providers } = fakeProviders([{ info: accountVault }])
  const provider = providers.providerOf(accountVault.id)
  const search = vi.spyOn(provider, "search")
  const result = {
    logins: [
      { id: "private-id", username: "private-user", title: "private-title" },
    ],
    notes: [{ id: "private-note", name: "private-name" }],
  }
  const pending = Promise.withResolvers<typeof result>()
  const error = new VaultError("private-error", "network")
  search.mockReturnValueOnce(pending.promise).mockRejectedValueOnce(error)
  journal.setRecording(true)
  const first = trace.search(provider, "private-one", "private-query")
  const second = trace.search(provider, "private-two", "private-query")
  const [one, two] = search.mock.calls.map((args) => args[2])
  if (!one || !two) throw new Error("Missing search trace")
  expect(one.id).not.toBe(two.id)
  one.result.candidates = 7
  two.result.candidates = 3
  await expect(second).rejects.toBe(error)
  pending.resolve(result)
  await expect(first).resolves.toBe(result)
  expect(journal.snapshot.entries).toMatchObject([
    {
      id: two.id,
      parentId: 90,
      status: "error",
      error: "network",
      result: { candidates: 3 },
    },
    {
      id: one.id,
      parentId: 90,
      status: "ok",
      source: "bitwarden",
      operation: "vault.search",
      channel: "match",
      result: { candidates: 7, matches: 2, logins: 1, notes: 1 },
    },
  ])
  expect(JSON.stringify(journal.snapshot)).not.toMatch(
    /private-|matchedLogins|params/,
  )
  journal.setRecording(false)
  await trace.search(provider, "private-three", "private-query")
  expect(search.mock.calls.at(-1)).toStrictEqual([
    "private-three",
    "private-query",
  ])
  expect(journal.snapshot.entries).toHaveLength(2)
})

it("does not inspect a late reply or turn a failed projection into a provider failure", async () => {
  const { journal, trace, provider, logins } = setup()
  const username = vi.fn((): string => {
    throw new Error("private-label")
  })
  const reply = [
    {
      id: "fixture",
      title: "fixture",
      get username() {
        return username()
      },
    },
  ]
  logins.mockResolvedValue(reply)
  const late = trace.lookup(provider, "fixture", page)
  journal.clear()
  await expect(late).resolves.toBe(reply)
  expect(username).not.toHaveBeenCalled()
  expect(journal.snapshot.entries).toEqual([])
  await expect(trace.lookup(provider, "fixture", page)).resolves.toBe(reply)
  expect(username).toHaveBeenCalledOnce()
  expect(journal.snapshot.entries).toMatchObject([{ status: "ok" }])
  expect(JSON.stringify(journal.snapshot)).not.toContain("private-label")
})

it("enables additional per-lookup diagnostics only for TRACE", async () => {
  const { journal, trace, provider, logins } = setup()
  journal.configure("DEBUG")
  await trace.lookup(provider, "fixture", page)
  expect(logins.mock.calls[0]?.[2]?.trace?.detail).toBeUndefined()
  journal.configure("TRACE")
  await trace.lookup(provider, "fixture", page)
  const lookup = logins.mock.calls[1]?.[2]?.trace
  lookup?.detail?.log("match.rule", {
    matchRule: "host",
    checks: 3,
    matches: 1,
  })
  expect(journal.snapshot.entries[0]).toMatchObject({
    level: "TRACE",
    parentId: lookup?.id,
    operation: "match.rule",
    params: { matchRule: "host", checks: 3, matches: 1 },
  })
})
