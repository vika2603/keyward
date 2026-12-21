import { providerName } from "@/components/keyward/brand-icon"
import { t } from "@/lib/i18n"
import type { ProviderKind, VaultInfo } from "@/lib/providers/types"

/** The choice of Bitwarden as a whole, a kind ID that the background matches against each account. */
const ALL_ACCOUNTS = "bitwarden"

/** A vault a site can be limited to. */
export interface VaultChoice {
  /** A vault's ID, or a provider's kind standing for all of its vaults. */
  id: string
  label: string
  kind: ProviderKind
}

/**
 * The vaults a site can be limited to: Passwords and Bitwarden as a whole, which takes in
 * accounts added later, and with several Bitwarden accounts each one of them.
 */
export function vaultChoices(vaults: readonly VaultInfo[]): VaultChoice[] {
  const accounts = vaults.filter((vault) => vault.kind === "bitwarden")
  const choices: VaultChoice[] = vaults
    .filter((vault) => vault.kind === "apple")
    .map((vault) => ({ id: vault.id, label: vault.label, kind: vault.kind }))
  if (accounts.length === 0) return choices
  choices.push({
    id: ALL_ACCOUNTS,
    label:
      accounts.length > 1
        ? t("options.sites.value.allBitwarden")
        : providerName("bitwarden"),
    kind: "bitwarden",
  })
  if (accounts.length > 1)
    choices.push(
      ...accounts.map((vault) => ({
        id: vault.id,
        label: vault.label,
        kind: vault.kind,
      })),
    )
  return choices
}

/** Whether a site's vault list checks the choice; Bitwarden as a whole checks each account. */
export function isVaultChecked(
  ids: readonly string[],
  accountIds: readonly string[],
  choiceId: string,
): boolean {
  return (
    ids.includes(choiceId) ||
    (accountIds.includes(choiceId) && ids.includes(ALL_ACCOUNTS))
  )
}

/**
 * A site's vault list after checking or unchecking one choice. Checking Bitwarden as a whole
 * replaces the accounts checked one by one; unchecking one account under it leaves the others
 * checked one by one. An empty list sets no limit.
 */
export function toggledVaults(
  ids: readonly string[],
  accountIds: readonly string[],
  choiceId: string,
  checked: boolean,
): string[] {
  if (choiceId === ALL_ACCOUNTS) {
    const others = ids.filter(
      (id) => id !== ALL_ACCOUNTS && !accountIds.includes(id),
    )
    return checked ? [...others, ALL_ACCOUNTS] : others
  }
  if (accountIds.includes(choiceId) && ids.includes(ALL_ACCOUNTS)) {
    // An earlier queued action may already have selected all accounts.
    if (checked) return [...ids]
    const rest = accountIds.filter((id) => id !== choiceId)
    return [...ids.filter((id) => id !== ALL_ACCOUNTS), ...rest]
  }
  const without = ids.filter((id) => id !== choiceId)
  return checked ? [...without, choiceId] : without
}
