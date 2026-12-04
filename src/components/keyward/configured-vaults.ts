import { APPLE_VAULT_ID } from "@/lib/providers/apple/vault-id"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import type { VaultInfo } from "@/lib/providers/types"
import type { Settings } from "@/lib/settings"
import { providerName } from "./brand-icon"

/** A Bitwarden account's vault, as the settings list it whether or not it is unlocked. */
export function vaultInfoOfAccount(account: AccountSummary): VaultInfo {
  return {
    id: account.vaultId,
    kind: "bitwarden",
    label: account.label,
    status: "ready",
  }
}

/** The vaults the settings offer as places to save: Passwords while it is on, and each account. */
export function configuredVaults(
  settings: Pick<Settings, "appleEnabled">,
  accounts: readonly AccountSummary[],
): VaultInfo[] {
  const apple: VaultInfo[] = settings.appleEnabled
    ? [
        {
          id: APPLE_VAULT_ID,
          kind: "apple",
          label: providerName("apple"),
          status: "ready",
        },
      ]
    : []
  return [...apple, ...accounts.map(vaultInfoOfAccount)]
}
