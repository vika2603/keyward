import { storage } from "wxt/utils/storage"
import { serialQueue } from "@/lib/serial-queue"
import type { LoginRef } from "./recent-usernames"

export type RecentFill = LoginRef & {
  username: string
  host: string
}

const enabled = storage.defineItem<boolean>("local:rememberRecentFills", {
  fallback: false,
})
const history = storage.defineItem<RecentFill[]>("session:recentFills", {
  fallback: [],
})
const write = serialQueue()

export function recordFill(entry: RecentFill) {
  return write(async () => {
    if (!(await enabled.getValue())) return
    const others = (await history.getValue()).filter(
      (item) =>
        item.vaultId !== entry.vaultId || item.loginId !== entry.loginId,
    )
    await history.setValue([entry, ...others].slice(0, 10))
  })
}
export function forgetRecentVault(id: string) {
  return write(async () => {
    const entries = await history.getValue()
    if (entries.some((item) => item.vaultId === id))
      await history.setValue(entries.filter((item) => item.vaultId !== id))
  })
}
export function recentFills(action: "list" | "enable" | "disable" | "clear") {
  return write(async () => {
    if (action === "disable" || action === "clear") await history.removeValue()
    if (action === "enable" || action === "disable")
      await enabled.setValue(action === "enable")
    const active = await enabled.getValue()
    return { enabled: active, entries: active ? await history.getValue() : [] }
  })
}
