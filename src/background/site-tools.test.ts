import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { rolesFor, setFieldRole } from "@/lib/saved-fields"
import { forgetRecentVault, recentFills, recordFill } from "./recent-fills"
import { siteToolClick } from "./site-menu"
import { isPaused, pauseSite } from "./site-pause"
import {
  recordSiteUse,
  setPinned,
  setSiteRanking,
  withSitePins,
} from "./site-pins"
import {
  accountVault,
  appleVault,
  pageModule,
  resetBackground,
  setFrame,
} from "./test-support"

vi.mock("./page", async () => (await import("./test-support")).pageModule)
beforeEach(() => resetBackground())
afterEach(() => {
  vi.useRealTimers()
})

it("keeps corrections specific to an origin and removes a reset choice", async () => {
  const origin = "https://a.example.com"
  const key = '["text","uid","","",""]'
  await Promise.all([
    setFieldRole(origin, key, "unknown"),
    setFieldRole(origin, key, "username"),
  ])
  expect(await rolesFor(origin)).toEqual([{ key, role: "username" }])
  expect(await rolesFor("http://a.example.com")).toEqual([])
  expect(await rolesFor("https://b.example.com")).toEqual([])
  await setFieldRole(origin, key, "auto")
  expect(await rolesFor(origin)).toEqual([])
})
it("saves a correction for the clicked frame only and confirms it after the write", async () => {
  const origin = "https://accounts.example.com"
  setFrame(1, 3, `${origin}/login`)
  const key = '["text","uid","","",""]'
  pageModule.sendToDocument.mockResolvedValueOnce(key)
  await siteToolClick(
    "loginMenus.role.username",
    1,
    3,
    new URL("https://example.org"),
  )
  expect(await rolesFor(origin)).toEqual([{ key, role: "username" }])
  expect(await rolesFor("https://example.org")).toEqual([])
  expect(pageModule.sendToDocument).toHaveBeenLastCalledWith(
    1,
    `1:3 ${origin}/login`,
    { type: "fieldRoleSaved", role: "username", origin },
  )
})
it("isolates pins by hostname and vault and keeps identifiers off disk", async () => {
  const host = "a.example.com"
  const logins = ["first", "private@example.com"].map((id) => ({
    id,
    username: id,
    title: "Test",
  }))
  const views = [appleVault, accountVault].map((v) => ({ ...v, logins }))
  const pin = (on: boolean) =>
    setPinned(host, appleVault.id, "private@example.com", on)
  await pin(true)
  const result = await withSitePins(views, host)
  expect(result[0]?.logins[0]).toMatchObject({
    id: "private@example.com",
    pinned: true,
  })
  expect(result[1]?.logins[0]?.id).toBe("first")
  expect((await withSitePins(views, "b.example.com"))[0]?.logins[0]?.id).toBe(
    "first",
  )
  expect(JSON.stringify(await fakeBrowser.storage.local.get())).not.toContain(
    "private@example.com",
  )
  await pin(false)
  expect((await withSitePins(views, host))[0]?.logins[0]?.id).toBe("first")
})
it("puts a pinned login first in its vault, which keeps its place among the vaults", async () => {
  const host = "a.example.com"
  const logins = ["first", "second"].map((id) => ({
    id,
    username: id,
    title: "Test",
  }))
  const views = [appleVault, accountVault].map((v) => ({ ...v, logins }))
  await setPinned(host, accountVault.id, "second", true)
  const result = await withSitePins(views, host)
  expect(result.map((v) => [v.id, v.logins.map(({ id }) => id)])).toEqual([
    [appleVault.id, ["first", "second"]],
    [accountVault.id, ["second", "first"]],
  ])
})
it("pauses only the selected tab and its embedded frames, or a host until expiry", async () => {
  vi.useFakeTimers()
  const host = "a.example.com"
  setFrame(1, 0, "https://a.example.com")
  await pauseSite(1, host, "tab")
  expect(await isPaused(1, "other.example", 7)).toBe(true)
  expect(await isPaused(1, "b.example.com")).toBe(false)
  expect(await isPaused(2, host)).toBe(false)
  await pauseSite(1, host, "resume")
  expect(await isPaused(1, host)).toBe(false)
  for (const [choice, minutes] of [
    ["quarter", 15],
    ["hour", 60],
  ] as const) {
    await pauseSite(1, host, choice)
    vi.advanceTimersByTime(minutes * 60000 - 1)
    expect(await isPaused(2, host)).toBe(true)
    vi.advanceTimersByTime(1)
    expect(await isPaused(2, host)).toBe(false)
  }
})
it("keeps at most ten distinct recent fills with opt-in, clearing on disable and lock", async () => {
  const fill = (id: number) =>
    recordFill({
      loginId: String(id),
      vaultId: id % 2 ? "a" : "b",
      host: "example.com",
      username: "user",
    })
  await fill(0)
  expect(await recentFills("list")).toEqual({ enabled: false, entries: [] })
  await recentFills("enable")
  await Promise.all(Array.from({ length: 12 }, (_, i) => fill(i)))
  await fill(5)
  const { entries } = await recentFills("list")
  expect(entries.map((item) => item.loginId)).toEqual([
    "5",
    "11",
    "10",
    "9",
    "8",
    "7",
    "6",
    "4",
    "3",
    "2",
  ])
  await forgetRecentVault("a")
  expect(
    (await recentFills("list")).entries.every((item) => item.vaultId === "b"),
  ).toBe(true)
  await recentFills("clear")
  expect(await recentFills("list")).toEqual({ enabled: true, entries: [] })
  await fill(7)
  await recentFills("disable")
  expect((await recentFills("enable")).entries).toEqual([])
})

it("learns only by opt-in, ranks frequent fills inside one host and vault, and clears on disable", async () => {
  vi.useFakeTimers()
  const host = "account.example.org"
  const logins = ["first", "frequent@example.org", "recent"].map((id) => ({
    id,
    username: id,
    title: "Test",
  }))
  const views = [appleVault, accountVault].map((vault) => ({
    ...vault,
    logins,
  }))
  const order = async (domain = host) =>
    (await withSitePins(views, domain)).map((view) =>
      view.logins.map((login) => login.id),
    )
  const used = () => recordSiteUse(host, appleVault.id, "frequent@example.org")
  await used()
  await setSiteRanking(true)
  expect((await order())[0]?.[0]).toBe("first")
  await Promise.all([used(), used()])
  vi.advanceTimersByTime(1000)
  await recordSiteUse(host, appleVault.id, "recent")
  const marked = async () =>
    (await withSitePins(views, host)).flatMap((v) =>
      v.logins.filter((l) => l.lastUsed).map((l) => [v.id, l.id]),
    )
  expect(await marked()).toEqual([[appleVault.id, "recent"]])
  expect(
    (await withSitePins(views.slice(1), host))[0]?.logins.some(
      (l) => l.lastUsed,
    ),
  ).toBe(false)
  expect((await order())[0]).toEqual([
    "frequent@example.org",
    "recent",
    "first",
  ])
  expect((await order())[1]?.[0]).toBe("first")
  expect((await order("other.example.org"))[0]?.[0]).toBe("first")
  expect(JSON.stringify(await fakeBrowser.storage.local.get())).not.toContain(
    "example.org",
  )
  await setPinned(host, appleVault.id, "first", true)
  expect((await order())[0]?.[0]).toBe("first")
  await setPinned(host, appleVault.id, "first", false)
  vi.advanceTimersByTime(91 * 86400000)
  expect(await marked()).toEqual([])
  expect((await order())[0]?.[0]).toBe("first")
  await used()
  await setSiteRanking(false)
  await setSiteRanking(true)
  expect((await order())[0]?.[0]).toBe("first")
})

it("marks the last session fill by exact host, vault and login without ranking", async () => {
  const host = "login.example.com"
  const views = [appleVault, accountVault].map((v) => ({
    ...v,
    logins: [{ id: "same", username: "alex", title: "Test" }],
  }))
  const marked = async (domain = host) =>
    (await withSitePins(views, domain))
      .filter((v) => v.logins.some((l) => l.lastUsed))
      .map((v) => v.id)
  await recentFills("enable")
  await recordFill({
    host,
    vaultId: accountVault.id,
    loginId: "same",
    username: "alex",
  })
  expect(await marked()).toEqual([accountVault.id])
  expect(await marked("other.example.com")).toEqual([])
  await recentFills("clear")
  expect(await marked()).toEqual([])
})
