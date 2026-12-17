import { isRecord } from "./guards"
import { serialQueue } from "./serial-queue"

export const VIEW_CACHE_KEY = "popup.viewCache"
export const VIEW_CACHE_TTL_MS = 2 * 60_000
const LOCK_KEY = "vault.locked"

/** A lock is distinct from a sync. Open views should drop private state only for this vault. */
export function announceVaultLock(vaultId: string): Promise<void> {
  return browser.storage.session.set({
    [LOCK_KEY]: { vaultId, nonce: crypto.randomUUID() },
  })
}

export function onVaultLock(leave: (vaultId: string) => void): () => void {
  const changed = (changes: Record<string, Browser.storage.StorageChange>) => {
    const lock: unknown = changes[LOCK_KEY]?.newValue
    if (isRecord(lock) && typeof lock.vaultId === "string") leave(lock.vaultId)
  }
  browser.storage.session.onChanged.addListener(changed)
  return () => browser.storage.session.onChanged.removeListener(changed)
}

const localQueue = serialQueue()

/** The popup and service worker share the same session cache, but run in separate contexts. */
export function withViewCache<T>(task: () => Promise<T>): Promise<T> {
  if (!globalThis.navigator?.locks) return localQueue(task)
  return navigator.locks.request(VIEW_CACHE_KEY, task)
}
