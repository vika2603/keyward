import type { PromptState } from "@/background/api"
import type { VaultInfo } from "@/lib/providers/types"

/** The vaults a new login is saved to until the user changes them. */
export function defaultSaveIdsOf(state: PromptState): string[] {
  if (state.defaultTargets && state.defaultTargets.length > 0)
    return state.defaultTargets
  const first = state.defaultTarget ?? state.targets[0]?.id ?? null
  return first ? [first] : []
}

/** The vaults holding the login an update replaces. */
export function updateVaultsOf(state: PromptState | null): VaultInfo[] {
  if (!state) return []
  if (state.updateVaults && state.updateVaults.length > 0)
    return state.updateVaults
  return state.updateVault ? [state.updateVault] : []
}

/** The vault the single-vault picker starts on: the first locked vault, or the default target. */
export function initialTargetOf(state: PromptState): string | null {
  if (state.mode === "locked") return state.lockedVaults[0]?.id ?? null
  return state.defaultTarget
}

/** `ids` with `id` added, or without it when it is already there. */
export function toggleId(ids: readonly string[], id: string): string[] {
  return ids.includes(id)
    ? ids.filter((current) => current !== id)
    : [...ids, id]
}

/** What the prompt offers and sends, derived from its state and the user's choice of vaults. */
export interface PromptSelection {
  update: boolean
  locked: boolean
  /** A new login is saved to vaults that are open. */
  saving: boolean
  updateVaults: VaultInfo[]
  selectedUpdateVaults: VaultInfo[]
  saveTargets: VaultInfo[]
  /** Several vaults to save to are checked in a list; a single one is picked from a menu. */
  multiSave: boolean
  selectedSaveVaults: VaultInfo[]
  /** The vaults the single-vault picker offers: the locked ones while locked. */
  vaultChoices: VaultInfo[]
  /** The one Bitwarden vault being saved to, whose folders the prompt offers. */
  folderVaultId: string | null
  /** The locked Bitwarden vault chosen to unlock, which asks for its master password. */
  lockedBitwardenId: string | null
  /** A Passwords vault takes part, which asks for confirmation on the Mac. */
  appleTarget: boolean
  /** A Bitwarden vault takes part in a save; it keeps a name of its own, while Apple names logins after their site. */
  namesLogin: boolean
  /** The vaults a confirm saves to or updates. */
  chosenIds: string[]
  /** At least one vault is chosen, so the prompt can be confirmed. */
  hasSelection: boolean
}

/** Derives the prompt's vault choices for the mode its state is in. */
export function promptSelection(
  state: PromptState | null,
  target: string | null,
  selectedSaveIds: readonly string[],
  selectedUpdateIds: readonly string[],
): PromptSelection {
  const update = state?.mode === "update"
  const locked = state?.mode === "locked"
  const saving = !update && !locked
  const updateVaults = updateVaultsOf(state)
  const selectedUpdateVaults = updateVaults.filter((vault) =>
    selectedUpdateIds.includes(vault.id),
  )
  const saveTargets = state?.targets ?? []
  const multiSave = saving && saveTargets.length > 1
  const selectedSaveVaults = multiSave
    ? saveTargets.filter((vault) => selectedSaveIds.includes(vault.id))
    : saveTargets.filter((vault) => vault.id === target)
  const selectedSaveBitwarden = selectedSaveVaults.filter(
    (vault) => vault.kind === "bitwarden",
  )
  const folderVaultId =
    selectedSaveBitwarden.length === 1
      ? (selectedSaveBitwarden[0]?.id ?? null)
      : null
  const vaultChoices = locked ? (state?.lockedVaults ?? []) : saveTargets
  const selectedLockedVault = locked
    ? vaultChoices.find((vault) => vault.id === target)
    : undefined
  const lockedBitwarden = locked && selectedLockedVault?.kind === "bitwarden"
  const appleTarget = (() => {
    if (update)
      return selectedUpdateVaults.some((vault) => vault.kind === "apple")
    if (locked) return selectedLockedVault?.kind === "apple"
    return selectedSaveVaults.some((vault) => vault.kind === "apple")
  })()
  const chosenIds = update
    ? [...selectedUpdateIds]
    : selectedSaveVaults.map((vault) => vault.id)
  const hasSelection = (() => {
    if (update) return selectedUpdateVaults.length > 0
    if (locked) return Boolean(target)
    return selectedSaveVaults.length > 0
  })()
  return {
    update,
    locked,
    saving,
    updateVaults,
    selectedUpdateVaults,
    saveTargets,
    multiSave,
    selectedSaveVaults,
    vaultChoices,
    folderVaultId,
    lockedBitwardenId: lockedBitwarden ? target : null,
    appleTarget,
    namesLogin: saving && selectedSaveBitwarden.length > 0,
    chosenIds,
    hasSelection,
  }
}
