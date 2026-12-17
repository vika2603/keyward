import { isRecord } from "@/lib/guards"
import {
  onVaultLock,
  VIEW_CACHE_KEY,
  VIEW_CACHE_TTL_MS,
  withViewCache,
} from "@/lib/popup-session"

const EXPIRY = "popup.expireView"

/** A new draft may have been entered before the list of eligible vaults arrived. */
function belongsToVault(
  cache: Record<string, unknown>,
  vaultId: string,
): boolean {
  const { view, addDraft, editDrafts, noteDrafts } = cache
  if (isRecord(view) && isRecord(view.vault) && view.vault.id === vaultId)
    return true
  if (isRecord(addDraft) && (!addDraft.vaultId || addDraft.vaultId === vaultId))
    return true
  if (
    isRecord(noteDrafts) &&
    noteDrafts.new &&
    (!cache.newNoteVaultId || cache.newNoteVaultId === vaultId)
  )
    return true
  return [editDrafts, noteDrafts].some(
    (drafts) =>
      isRecord(drafts) &&
      Object.keys(drafts).some((key) => key.startsWith(`${vaultId}:`)),
  )
}

/** Recheck the timestamp when the alarm fires. A newer draft may have extended the deadline. */
async function checkCache(lockedVault?: string): Promise<void> {
  const cache: unknown = (await browser.storage.session.get(VIEW_CACHE_KEY))[
    VIEW_CACHE_KEY
  ]
  if (!isRecord(cache)) return
  const expiry =
    typeof cache.savedAt === "number" ? cache.savedAt + VIEW_CACHE_TTL_MS : 0
  if (
    expiry <= Date.now() ||
    (lockedVault && belongsToVault(cache, lockedVault))
  ) {
    await browser.storage.session.remove(VIEW_CACHE_KEY)
    return
  }
  await browser.alarms.create(EXPIRY, { when: expiry })
}

/** The browser may have closed the popup long before a vault locks or a draft expires. */
export function watchPopupSession(): void {
  const check = (vaultId?: string) =>
    void withViewCache(() => checkCache(vaultId)).catch(() => {})
  onVaultLock(check)
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === EXPIRY) check()
  })
  browser.storage.session.onChanged.addListener((changes) => {
    const change = changes[VIEW_CACHE_KEY]
    if (change?.newValue && !change.oldValue) check()
  })
  check()
}
