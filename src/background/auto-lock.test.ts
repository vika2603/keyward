import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  loadSession,
  touchAccount,
} from "@/lib/providers/bitwarden/account-store"
import { BitwardenProvider } from "@/lib/providers/bitwarden/bitwarden-provider"
import {
  seedUnlockedAccount,
  testVaultCrypto,
} from "@/lib/providers/bitwarden/test-sdk"
import { updateSettings } from "@/lib/settings"
import { AUTO_LOCK_ALARM, watchAutoLock } from "./auto-lock"

const START = new Date("2026-12-01T09:00:00Z").getTime()

/** A service worker started anew: the listeners of the one before are gone, storage is kept. */
function startWorker(): {
  provider: BitwardenProvider
  started: Promise<void>
} {
  fakeBrowser.alarms.onAlarm.removeAllListeners()
  const provider = new BitwardenProvider(async () => testVaultCrypto)
  return { provider, started: watchAutoLock([provider]) }
}

/**
 * Fires the alarms that are due, as the browser does: a one-time alarm is gone once it fired, and
 * a repeating one is due again a period later.
 */
async function fireDueAlarms(): Promise<void> {
  for (const alarm of await fakeBrowser.alarms.getAll()) {
    if (alarm.scheduledTime > Date.now()) continue
    if (alarm.periodInMinutes === undefined) {
      await fakeBrowser.alarms.clear(alarm.name)
    } else {
      await fakeBrowser.alarms.create(alarm.name, {
        delayInMinutes: alarm.periodInMinutes,
        periodInMinutes: alarm.periodInMinutes,
      })
    }
    await fakeBrowser.alarms.onAlarm.trigger(alarm)
  }
}

async function scheduledTime(): Promise<number | undefined> {
  return (await fakeBrowser.alarms.get(AUTO_LOCK_ALARM))?.scheduledTime
}

/** An unlocked account last used now. */
async function seedUsedAccount(): Promise<{
  accountId: string
  vaultId: string
}> {
  const seeded = await seedUnlockedAccount({
    userId: "user-idle",
    userKey: new Uint8Array(64),
  })
  await touchAccount(seeded.accountId)
  return seeded
}

beforeEach(() => {
  fakeBrowser.reset()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(START)
})

afterEach(() => {
  vi.useRealTimers()
})

describe("auto-lock alarm", () => {
  it("is set for when the unlocked account goes idle and kept when the worker starts again", async () => {
    await seedUsedAccount()
    await startWorker().started
    expect(await scheduledTime()).toBe(START + 15 * 60_000)

    vi.advanceTimersByTime(40_000)
    await startWorker().started

    expect(await scheduledTime()).toBe(START + 15 * 60_000)
  })

  it("schedules the earliest deadline and asks every participating provider to lock", async () => {
    fakeBrowser.alarms.onAlarm.removeAllListeners()
    const session = (deadline: number | null) => ({
      onChange: vi.fn(),
      lockAll: vi.fn(async () => {}),
      nextIdleLockAt: vi.fn(async () => deadline),
      lockIdle: vi.fn(async () => {}),
    })
    const sessions = [
      session(START + 90000),
      session(null),
      session(START + 60000),
    ]
    await watchAutoLock(sessions)
    expect(await scheduledTime()).toBe(START + 60000)
    vi.advanceTimersByTime(60000)
    await fireDueAlarms()
    await vi.waitFor(() => {
      for (const provider of sessions)
        expect(provider.lockIdle).toHaveBeenCalledWith(15)
    })
  })

  it("retries an unavailable provider without postponing an earlier deadline", async () => {
    fakeBrowser.alarms.onAlarm.removeAllListeners()
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    vi.spyOn(provider, "nextIdleLockAt").mockRejectedValue(
      new Error("unavailable"),
    )
    await watchAutoLock([provider])
    expect(await scheduledTime()).toBe(START + 60000)
    await fakeBrowser.alarms.create(AUTO_LOCK_ALARM, { when: START + 30000 })
    await watchAutoLock([provider])
    expect(await scheduledTime()).toBe(START + 30000)
  })

  it("is not set while no account is unlocked", async () => {
    await startWorker().started

    expect(await scheduledTime()).toBeUndefined()
  })

  it("is cleared when the account locks or auto-lock is turned off", async () => {
    const { vaultId } = await seedUsedAccount()
    const { provider, started } = startWorker()
    await started

    await updateSettings({ autoLockMinutes: null })
    await vi.waitFor(async () => expect(await scheduledTime()).toBeUndefined())
    await updateSettings({ autoLockMinutes: 5 })
    await vi.waitFor(async () =>
      expect(await scheduledTime()).toBe(START + 5 * 60_000),
    )
    await provider.lock(vaultId)
    await vi.waitFor(async () => expect(await scheduledTime()).toBeUndefined())
  })

  it("is set again for a later time when the account was used after it was set", async () => {
    const { accountId } = await seedUsedAccount()
    await updateSettings({ autoLockMinutes: 1 })
    await startWorker().started

    vi.advanceTimersByTime(30_000)
    await touchAccount(accountId)
    vi.advanceTimersByTime(30_000)
    await fireDueAlarms()

    await vi.waitFor(async () =>
      expect(await scheduledTime()).toBe(START + 90_000),
    )
    expect(await loadSession(accountId)).not.toBeNull()
  })

  it("is due at the moment the idle account locks", async () => {
    const { accountId } = await seedUsedAccount()
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    const lockAt = await provider.nextIdleLockAt(1)
    if (lockAt === null) throw new Error("No lock is due")

    vi.setSystemTime(lockAt)
    await provider.lockIdle(1)

    expect(await loadSession(accountId)).toBeNull()
  })

  it("locks an idle account although the worker starts again every 40 seconds", async () => {
    const { accountId } = await seedUsedAccount()
    await updateSettings({ autoLockMinutes: 1 })

    for (let restart = 0; restart < 3; restart++) {
      await startWorker().started
      vi.advanceTimersByTime(40_000)
      await fireDueAlarms()
    }

    await vi.waitFor(async () =>
      expect(await loadSession(accountId)).toBeNull(),
    )
  })
})
