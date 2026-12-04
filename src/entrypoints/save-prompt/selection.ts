import type { PromptState } from "@/background/api"
import { confirmsWithSystem } from "@/components/keyward/vault-traits"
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

/**
 * Whether a vault keeps a new login's name and folder. A background older than the prompt does not
 * say; its Bitwarden vaults are then the ones that keep them.
 */
export function keepsNameAndFolder(
  state: PromptState | null,
  vault: VaultInfo,
): boolean {
  const detailTargetIds = state?.detailTargetIds
  if (detailTargetIds) return detailTargetIds.includes(vault.id)
  return vault.kind === "bitwarden"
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
  /** The one vault being saved to that keeps folders, whose folders the prompt offers. */
  folderVaultId: string | null
  /** The locked Bitwarden vault chosen to unlock, which asks for its master password. */
  lockedBitwardenId: string | null
  /** A vault the system confirms for takes part, so the Mac asks for confirmation. */
  confirmsWithSystem: boolean
  /** A vault that keeps a login's name takes part in a save; the others name logins after their site. */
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
  const selectedDetailVaults = selectedSaveVaults.filter((vault) =>
    keepsNameAndFolder(state, vault),
  )
  const folderVaultId =
    selectedDetailVaults.length === 1
      ? (selectedDetailVaults[0]?.id ?? null)
      : null
  const vaultChoices = locked ? (state?.lockedVaults ?? []) : saveTargets
  const selectedLockedVault = locked
    ? vaultChoices.find((vault) => vault.id === target)
    : undefined
  const lockedBitwarden = locked && selectedLockedVault?.kind === "bitwarden"
  const systemConfirms = (() => {
    if (update) return selectedUpdateVaults.some(confirmsWithSystem)
    if (locked)
      return (
        selectedLockedVault !== undefined &&
        confirmsWithSystem(selectedLockedVault)
      )
    return selectedSaveVaults.some(confirmsWithSystem)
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
    confirmsWithSystem: systemConfirms,
    namesLogin: saving && selectedDetailVaults.length > 0,
    chosenIds,
    hasSelection,
  }
}

/** The vaults the user chose to save to or update, kept while the prompt's state loads again. */
export interface VaultChoices {
  target: string | null
  saveIds: string[]
  updateIds: string[]
}

/** The ids of `chosen` that `offered` still has, or `fallback` when it has none of them. */
function stillOffered(
  chosen: readonly string[],
  offered: readonly VaultInfo[],
  fallback: string[],
): string[] {
  const offeredIds = new Set(offered.map((vault) => vault.id))
  const kept = chosen.filter((id) => offeredIds.has(id))
  return kept.length > 0 ? kept : fallback
}

/**
 * The user's choices of vaults once the state loads again as `next`: the chosen vaults it still
 * offers, leaving out any it no longer does, as one that saved the login before a failure. Where
 * none of a choice is left, the choice falls back to the state's default.
 */
export function keptChoicesOf(
  next: PromptState,
  chosen: VaultChoices,
): VaultChoices {
  const updateVaults = updateVaultsOf(next)
  const pickerVaults = next.mode === "locked" ? next.lockedVaults : next.targets
  const targetOffered = pickerVaults.some((vault) => vault.id === chosen.target)
  return {
    target: targetOffered ? chosen.target : initialTargetOf(next),
    saveIds: stillOffered(chosen.saveIds, next.targets, defaultSaveIdsOf(next)),
    updateIds: stillOffered(
      chosen.updateIds,
      updateVaults,
      updateVaults.map((vault) => vault.id),
    ),
  }
}
