import { callBackground } from "@/background/api"
import {
  clearViewCache,
  loadViewCache,
  type PopupViewCache,
} from "./view-cache"
import type { View } from "./views"

/**
 * Whether `view` shows an item of a vault that is locked or gone, where it could only report
 * failures. A view of no single vault, or a check the background cannot answer, counts as usable.
 */
export async function showsLockedVault(view: View): Promise<boolean> {
  if (!("vault" in view)) return false
  const vaultId = view.vault.id
  try {
    const { vaults } = await callBackground("popup.state", null)
    return !vaults.some(
      (vault) => vault.id === vaultId && vault.status === "ready",
    )
  } catch {
    return false
  }
}

/**
 * The cache to reopen the popup on. When the vault of its view has locked since it was saved, the
 * cache goes with its drafts, and the popup opens on the list where the vault can be unlocked.
 */
export async function loadReopenableCache(): Promise<PopupViewCache | null> {
  const cached = await loadViewCache()
  if (!cached) return null
  if (!(await showsLockedVault(cached.view))) return cached
  await clearViewCache()
  return null
}
