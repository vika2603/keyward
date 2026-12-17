import { callBackground } from "@/background/api"
import {
  clearViewCache,
  loadViewCache,
  type PopupViewCache,
} from "./view-cache"
import type { View } from "./views"

/** A missing reply cannot authorize reopening an item, but a transient error need not erase edits. */
async function vaultAccess(vaultId: string) {
  try {
    const { vaults } = await callBackground("popup.state", { statusOnly: true })
    const ready = vaults.some(
      (vault) => vault.id === vaultId && vault.status === "ready",
    )
    return ready ? "ready" : "locked"
  } catch {
    return "unknown"
  }
}

export async function showsLockedVault(view: View): Promise<boolean> {
  return "vault" in view && (await vaultAccess(view.vault.id)) === "locked"
}

/** Reopen a private view only when the vault still grants access. */
export async function loadReopenableCache(): Promise<PopupViewCache | null> {
  const cached = await loadViewCache()
  if (!cached) return null
  const { view } = cached
  const vaultId = "vault" in view ? view.vault.id : cached.addDraft?.vaultId
  if (!vaultId) return cached
  const access = await vaultAccess(vaultId)
  if (access === "ready") return cached
  if (access === "locked") await clearViewCache()
  return null
}
