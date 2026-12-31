import { beforeEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  announceVaultLock,
  VIEW_CACHE_KEY,
  VIEW_CACHE_TTL_MS,
  withViewCache,
} from "@/lib/popup-session"
import { clearPopupSearch, watchPopupSession } from "./popup-session"

const session = fakeBrowser.storage.session
const start = Date.UTC(2026, 0, 1)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(start)
  fakeBrowser.reset()
  watchPopupSession()
})

async function readCache() {
  return withViewCache(
    async () => (await session.get(VIEW_CACHE_KEY))[VIEW_CACHE_KEY],
  )
}
async function draft() {
  await session.set({
    [VIEW_CACHE_KEY]: {
      savedAt: Date.now(),
      addDraft: { vaultId: "bitwarden:a", password: "dummy" },
    },
  })
  await readCache()
}

it("finishes a closed popup's clear without changing drafts, position or expiry", async () => {
  const saved = {
    savedAt: start,
    view: { name: "main" },
    place: { tab: "bitwarden", scrollTop: 123 },
    addDraft: { vaultId: "bitwarden:a", username: "fixture" },
  }
  await session.set({
    [VIEW_CACHE_KEY]: { ...saved, query: "fixture", searchId: "first" },
  })
  vi.advanceTimersByTime(500)
  await clearPopupSearch("first")
  expect(await readCache()).toStrictEqual({ ...saved, query: "" })
})

it("ignores delayed clears after a new search, navigation or vault lock", async () => {
  const current = {
    savedAt: start,
    view: { name: "main" },
    query: "later",
    searchId: "second",
    addDraft: { vaultId: "bitwarden:a" },
  }
  await session.set({ [VIEW_CACHE_KEY]: current })
  await clearPopupSearch("first")
  expect(await readCache()).toStrictEqual(current)
  const other = { ...current, view: { name: "generator" } }
  await session.set({ [VIEW_CACHE_KEY]: other })
  await clearPopupSearch("second")
  expect(await readCache()).toStrictEqual(other)
  await announceVaultLock("bitwarden:a")
  await clearPopupSearch("second")
  expect(await readCache()).toBeUndefined()
})

it("removes the draft at expiry, rescheduling an earlier alarm after another edit", async () => {
  await draft()
  const [alarm] = await fakeBrowser.alarms.getAll()
  if (!alarm) throw new Error("Expected a popup alarm")
  expect(alarm.scheduledTime).toBe(start + VIEW_CACHE_TTL_MS)
  vi.setSystemTime(start + 10000)
  await draft()
  vi.setSystemTime(alarm.scheduledTime)
  await fakeBrowser.alarms.onAlarm.trigger(alarm)
  expect(await readCache()).toBeDefined()
  const later = await fakeBrowser.alarms.get(alarm.name)
  if (!later) throw new Error("Expected a renewed popup alarm")
  expect(later.scheduledTime).toBe(alarm.scheduledTime + 10000)
  vi.setSystemTime(later.scheduledTime)
  await fakeBrowser.alarms.onAlarm.trigger(later)
  expect(await readCache()).toBeUndefined()
})

it("ignores a different vault's lock and removes this vault's draft without touching generator history", async () => {
  await fakeBrowser.storage.local.set({ "generator.history": ["test"] })
  await draft()
  await announceVaultLock("apple")
  expect(await readCache()).toBeDefined()
  await announceVaultLock("bitwarden:a")
  expect(await readCache()).toBeUndefined()
  expect(await fakeBrowser.storage.local.get("generator.history")).toEqual({
    "generator.history": ["test"],
  })
})
