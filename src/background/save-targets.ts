import type { VaultInfo } from "@/lib/providers/types"
import { getSettings, siteSettingsFor } from "@/lib/settings"
import type { Providers } from "./providers"

/** A vault that can store a new login, with the traits the popup's add form follows. */
export interface SaveTarget extends VaultInfo {
  /** As `VaultTraits.keepsLoginDetails`; left out by a background older than the view. */
  keepsLoginDetails?: boolean
  /** As `VaultTraits.needsPassword`; left out by a background older than the view. */
  needsPassword?: boolean
  needsUsernameAndSite?: boolean
}

export function saveTargetOf(
  providers: Providers,
  vault: VaultInfo,
): SaveTarget {
  const { traits } = providers.providerOf(vault.id)
  return {
    ...vault,
    keepsLoginDetails: traits.keepsLoginDetails,
    needsPassword: traits.needsPassword,
    needsUsernameAndSite: traits.needsUsernameAndSite,
  }
}

/** Vaults that can store a login for the page right now. */
export async function saveTargets(
  providers: Providers,
  page: URL,
): Promise<VaultInfo[]> {
  return (await providers.vaultsForPage(page)).filter(
    (vault) =>
      vault.status === "ready" && providers.providerOf(vault.id).canSave(page),
  )
}

/**
 * Vaults a save prompt offers for the page: those that can store the login, except any the user
 * told never to save logins for the site. A vault that cannot answer stays in.
 */
export async function promptTargets(
  providers: Providers,
  page: URL,
): Promise<VaultInfo[]> {
  const targets = await saveTargets(providers, page)
  const refusals = await Promise.all(
    targets.map((vault) =>
      (
        providers.providerOf(vault.id).refusesSaving?.(vault.id, page) ??
        Promise.resolve(false)
      ).catch(() => false),
    ),
  )
  return targets.filter((_, index) => !refusals[index])
}

/**
 * Default vault IDs a new login goes to on `page`: the matching site rule's `saveTargets` filtered
 * to available targets, or the global `defaultSaveTarget`, or the first target.
 */
export async function defaultTargetsForPage(
  targets: VaultInfo[],
  page?: URL | null,
): Promise<string[]> {
  const settings = await getSettings()
  const { defaultSaveTarget } = settings
  const availableIds = new Set(targets.map((target) => target.id))
  if (page) {
    const ruleTargets = siteSettingsFor(settings, page.hostname).saveTargets
    if (ruleTargets.length) {
      const matched = ruleTargets.filter((id) => availableIds.has(id))
      if (matched.length > 0) return matched
    }
  }
  const fallback =
    targets.find((target) => target.id === defaultSaveTarget)?.id ??
    targets[0]?.id ??
    null
  return fallback ? [fallback] : []
}

/** The vault a new login goes to unless the user picks another: the rule's first target, the global default, or the first. */
export async function defaultTarget(
  targets: VaultInfo[],
  page?: URL | null,
): Promise<string | null> {
  return (await defaultTargetsForPage(targets, page))[0] ?? null
}
