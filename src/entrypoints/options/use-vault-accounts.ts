import { useEffect, useMemo } from "react"
import { onVaultsChanged } from "@/background/api"
import { configuredVaults } from "@/components/keyward/configured-vaults"
import { notifyError } from "@/components/keyward/notify"
import { useBackgroundQuery } from "@/hooks/use-background-query"

const NO_ACCOUNTS = [] as const

export function useVaultAccounts() {
  const {
    data,
    error,
    reload: load,
  } = useBackgroundQuery("bitwarden.accounts", null, { onError: notifyError })
  const accounts = data ?? NO_ACCOUNTS
  useEffect(() => onVaultsChanged(load), [load])

  /** Whether the accounts are known, or that they cannot be read. */
  const looked = data !== null || error !== null
  return { accounts, looked, load }
}

/** Keep the vault list and labels stable while a rule is being edited. */
export function useConfiguredVaults(appleEnabled = false) {
  const { accounts, looked } = useVaultAccounts()
  return useMemo(() => {
    const vaults = configuredVaults({ appleEnabled }, accounts)
    const vaultNames = new Map(vaults.map(({ id, label }) => [id, label]))
    return { vaults, vaultNames, looked }
  }, [appleEnabled, accounts, looked])
}
