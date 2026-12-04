import type { BitwardenProvider } from "@/lib/providers/bitwarden/bitwarden-provider"
import { serialQueue } from "@/lib/serial-queue"
import { getSettings, settingsItem } from "@/lib/settings"

export const AUTO_LOCK_ALARM = "autoLock"

/** Schedules run one at a time, so an older reading of the accounts never replaces a newer one. */
const scheduling = serialQueue()

/** When the auto-lock setting next locks an account; null when it is off or none is unlocked. */
async function nextLockAt(
  bitwarden: BitwardenProvider,
): Promise<number | null> {
  const { autoLockMinutes } = await getSettings()
  if (autoLockMinutes === null) return null
  return bitwarden.nextIdleLockAt(autoLockMinutes)
}

/**
 * Sets the alarm to when the first unlocked account will have sat idle for the auto-lock time,
 * and clears it while there is nothing to lock. An alarm due no later is kept: activity since it
 * was set only makes it fire early, and the schedule is evaluated again when it fires.
 */
export function scheduleAutoLock(bitwarden: BitwardenProvider): Promise<void> {
  return scheduling(async () => {
    const lockAt = await nextLockAt(bitwarden)
    if (lockAt === null) {
      await browser.alarms.clear(AUTO_LOCK_ALARM)
      return
    }
    const existing = await browser.alarms.get(AUTO_LOCK_ALARM)
    const isDueInTime =
      existing !== undefined &&
      existing.periodInMinutes === undefined &&
      existing.scheduledTime <= lockAt
    if (isDueInTime) return
    await browser.alarms.create(AUTO_LOCK_ALARM, { when: lockAt })
  })
}

/** Locks the accounts idle for the auto-lock time, then sets the alarm for the next one. */
async function lockIdleAccounts(bitwarden: BitwardenProvider): Promise<void> {
  const { autoLockMinutes } = await getSettings()
  if (autoLockMinutes !== null) await bitwarden.lockIdle(autoLockMinutes)
  await scheduleAutoLock(bitwarden)
}

/**
 * Locks Bitwarden accounts left idle for the auto-lock time. The alarm exists only while an
 * account is unlocked and auto-lock is on, so a browser with nothing to lock is not woken, and a
 * worker start never moves it later. Listeners are registered synchronously; the result settles
 * once the alarm suits the state the worker started in.
 */
export function watchAutoLock(bitwarden: BitwardenProvider): Promise<void> {
  const schedule = () => scheduleAutoLock(bitwarden).catch(() => {})
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === AUTO_LOCK_ALARM)
      void lockIdleAccounts(bitwarden).catch(() => {})
  })
  bitwarden.onChange(() => void schedule())
  settingsItem.watch((next, previous) => {
    if (next?.autoLockMinutes !== previous?.autoLockMinutes) void schedule()
  })
  return schedule()
}
