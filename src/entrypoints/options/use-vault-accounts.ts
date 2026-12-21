import { useEffect } from "react"
import { VAULTS_CHANGED_KEY } from "@/background/api"
import { notifyError } from "@/components/keyward/notify"
import { useBackgroundQuery } from "@/hooks/use-background-query"

export function useVaultAccounts() {
  const { data, reload: load } = useBackgroundQuery(
    "bitwarden.accounts",
    null,
    { onError: notifyError },
  )
  const accounts = data ?? []
  useEffect(() => {
    const refresh = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && VAULTS_CHANGED_KEY in changes) load()
    }
    browser.storage.onChanged.addListener(refresh)
    return () => browser.storage.onChanged.removeListener(refresh)
  }, [load])

  return { accounts, load }
}
