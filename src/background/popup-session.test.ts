import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  announceVaultLock,
  VIEW_CACHE_KEY,
  VIEW_CACHE_TTL_MS,
  withViewCache,
} from "@/lib/popup-session"
import { watchPopupSession } from "./popup-session"

const session = fakeBrowser.storage.session
const start = Date.UTC(2026, 0, 1)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(start)
  fakeBrowser.reset()
  watchPopupSession()
})
afterEach(() => {
  vi.useRealTimers()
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
