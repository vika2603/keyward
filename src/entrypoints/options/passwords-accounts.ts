import { useEffect, useEffectEvent, useState } from "react"
import { callBackground, VAULTS_CHANGED_KEY } from "@/background/api"
import { onVaultLock } from "@/lib/popup-session"
import type { SignInTarget } from "./server-picker"

/** An account that Passwords keeps for the web vault of a server. */
export interface PasswordsAccount {
  loginId: string
  email: string
  target: SignInTarget
}

/** The accounts Passwords keeps for these servers; a server it cannot be asked about adds none. */
export async function passwordsAccountsFor(
  targets: readonly SignInTarget[],
): Promise<PasswordsAccount[]> {
  const listed = await Promise.all(
    targets.map(async (target) => {
      const logins = await callBackground(
        "bitwarden.passwordsLogins",
        target,
      ).catch(() => [])
      return logins.map(({ loginId, email }) => ({ loginId, email, target }))
    }),
  )
  return listed.flat()
}

/** Those accounts, asked for again as servers are added and as Passwords opens or locks. */
export function usePasswordsAccounts(
  targets: readonly SignInTarget[],
  initial: readonly PasswordsAccount[],
): readonly PasswordsAccount[] {
  const [accounts, setAccounts] = useState(initial)
  const [loadCount, setLoadCount] = useState(0)
  const load = useEffectEvent(() => passwordsAccountsFor(targets))
  const key = JSON.stringify(targets)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` and `loadCount` ask again.
  useEffect(() => {
    let current = true
    void load().then((loaded) => {
      if (current) setAccounts(loaded)
    })
    return () => {
      current = false
    }
  }, [key, loadCount])
  useEffect(() => {
    const reload = () => setLoadCount((count) => count + 1)
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && VAULTS_CHANGED_KEY in changes) reload()
    }
    browser.storage.onChanged.addListener(changed)
    const stop = onVaultLock(() => {
      setAccounts([])
      reload()
    })
    return () => {
      stop()
      browser.storage.onChanged.removeListener(changed)
    }
  }, [])
  return accounts
}
