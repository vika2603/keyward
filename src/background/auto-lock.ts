import type { IdleLock } from "@/lib/providers/types"
import { serialQueue } from "@/lib/serial-queue"
import { getSettings, settingsItem } from "@/lib/settings"

export const AUTO_LOCK_ALARM = "autoLock"
const LOCK_RETRY_MS = 60_000

/** Schedules run one at a time, so an older reading of the accounts never replaces a newer one. */
const scheduling = serialQueue()

/** When the auto-lock setting next locks an account; null when it is off or none is unlocked. */
async function nextLockAt(
  sessions: readonly IdleLock[],
): Promise<number | null> {
  const { autoLockMinutes } = await getSettings()
  if (autoLockMinutes === null) return null
  // One unavailable provider must not leave the others without a lock alarm.
  const deadlines = await Promise.allSettled(
    sessions.map((session) => session.nextIdleLockAt(autoLockMinutes)),
  )
  const active = deadlines.flatMap((result) => {
    if (result.status === "rejected") return [Date.now() + LOCK_RETRY_MS]
    return result.value === null ? [] : [result.value]
  })
  return active.length ? Math.min(...active) : null
}

/**
 * Sets the alarm to when the first unlocked account will have sat idle for the auto-lock time,
 * and clears it while there is nothing to lock. An alarm due no later is kept: activity since it
 * was set only makes it fire early, and the schedule is evaluated again when it fires.
 */
function scheduleAutoLock(sessions: readonly IdleLock[]): Promise<void> {
  return scheduling(async () => {
    const lockAt = await nextLockAt(sessions)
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
async function lockIdleAccounts(sessions: readonly IdleLock[]): Promise<void> {
  const { autoLockMinutes } = await getSettings()
  if (autoLockMinutes !== null)
    await Promise.allSettled(
      sessions.map((session) => session.lockIdle(autoLockMinutes)),
    )
  await scheduleAutoLock(sessions)
}

/**
 * Register listeners before reading any session. An earlier alarm survives a worker restart.
 * With no unlocked sessions there is no alarm, unless a provider needs another check.
 */
export function watchAutoLock(sessions: readonly IdleLock[]): Promise<void> {
  const schedule = () => scheduleAutoLock(sessions).catch(() => {})
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === AUTO_LOCK_ALARM)
      void lockIdleAccounts(sessions).catch(() => {})
  })
  for (const session of sessions) session.onChange(() => void schedule())
  settingsItem.watch((next, previous) => {
    if (next?.autoLockMinutes !== previous?.autoLockMinutes) void schedule()
  })
  return schedule()
}
