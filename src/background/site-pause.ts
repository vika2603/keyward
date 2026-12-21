import { storage } from "wxt/utils/storage"
import { serialQueue } from "@/lib/serial-queue"
import { frameUrl } from "./page"
import { refreshFrames } from "./storage-access"

type Pause = { host: string; tabId: number | null; until: number | null }
const pauses = storage.defineItem<Pause[]>("session:sitePauses", {
  fallback: [],
})
const CHANGE = "sitePause.expiry"
const queue = serialQueue()

function active(pause: Pause) {
  return pause.until === null || pause.until > Date.now()
}
export async function isPaused(tabId: number, host: string, frameId = 0) {
  const entries = (await pauses.getValue()).filter(
    (p) => active(p) && (p.tabId === null || p.tabId === tabId),
  )
  if (!entries.length) return false
  if (entries.some((p) => p.host === host)) return true
  if (frameId === 0) return false
  const top = await frameUrl(tabId, 0)
  return entries.some((p) => p.host === top?.hostname)
}

function change(update: (current: Pause[]) => Pause[]) {
  return queue(async () => {
    const previous = await pauses.getValue()
    const next = update(previous.filter(active))
    if (
      previous.length === next.length &&
      previous.every((p, i) => p === next[i])
    )
      return
    await pauses.setValue(next)
    const when = Math.min(...next.map((p) => p.until ?? Infinity))
    if (Number.isFinite(when)) await browser.alarms.create(CHANGE, { when })
    else await browser.alarms.clear(CHANGE)
  })
}
export type PauseChoice = "quarter" | "hour" | "tab" | "resume"
export function pauseSite(tabId: number, host: string, choice: PauseChoice) {
  return change((current) => {
    const next = current.filter(
      (p) => p.host !== host || (p.tabId !== null && p.tabId !== tabId),
    )
    if (choice === "tab") next.push({ host, tabId, until: null })
    else if (choice !== "resume")
      next.push({
        host,
        tabId: null,
        until: Date.now() + (choice === "hour" ? 60 : 15) * 60_000,
      })
    return next
  })
}

export function watchPauses(refresh: () => void) {
  pauses.watch(() => {
    refresh()
    void refreshFrames().catch(() => {})
  })
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === CHANGE) void change((items) => items)
  })
  browser.tabs.onRemoved.addListener(
    (tabId) => void change((items) => items.filter((p) => p.tabId !== tabId)),
  )
}
