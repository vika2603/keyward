import { useEffect, useEffectEvent, useState } from "react"
import { callBackground, VAULTS_CHANGED_KEY } from "@/background/api"
import type { PasswordsAvailability } from "@/background/master-password"
import { onVaultLock } from "@/lib/popup-session"
import type { SignInTarget } from "./server-picker"

/** An account that Passwords keeps for the web vault of a server. */
export interface PasswordsAccount {
  loginId: string
  email: string
  title?: string
  target: SignInTarget
}

export function accountLabel(account: PasswordsAccount) {
  return account.title ? `${account.title} · ${account.email}` : account.email
}

/** What Passwords offers for signing in to servers. */
export interface PasswordsOffer {
  /** The accounts it keeps for them. */
  accounts: readonly PasswordsAccount[]
  /** How it stands for each server asked about, by the server's address. */
  standing: ReadonlyMap<string, PasswordsAvailability>
}

/** The offer before Passwords answers, and without it. */
export const NO_PASSWORDS_OFFER: PasswordsOffer = {
  accounts: [],
  standing: new Map(),
}

/**
 * Whether Passwords lists the server's accounts only once the user pairs it. A server not asked
 * about yet is taken to stand as the others do, so that choosing it moves nothing in the form.
 */
export function waitsForPairing(
  offer: PasswordsOffer,
  server: string,
): boolean {
  const known = offer.standing.get(server)
  if (known) return known === "locked"
  return [...offer.standing.values()].includes("locked")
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
      return logins.map(({ loginId, email, title }) => ({
        loginId,
        email,
        title,
        target,
      }))
    }),
  )
  return listed.flat()
}

/** How Passwords stands for a server; a background that cannot say leaves it out of the form. */
export function passwordsStandingFor(
  target: SignInTarget,
): Promise<PasswordsAvailability> {
  return callBackground("bitwarden.passwordsAvailability", target).catch(
    () => "off" as const,
  )
}

export async function passwordsOfferFor(
  targets: readonly SignInTarget[],
): Promise<PasswordsOffer> {
  const [accounts, standings] = await Promise.all([
    passwordsAccountsFor(targets),
    Promise.all(targets.map(passwordsStandingFor)),
  ])
  const standing = new Map(
    targets.map(({ server }, index) => [server, standings[index] ?? "off"]),
  )
  return { accounts, standing }
}

/**
 * That offer, asked for again as servers are added, as a vault opens or locks, and as the page is
 * shown again: Passwords can be set up or switched off elsewhere without either being announced.
 */
export function usePasswordsOffer(
  targets: readonly SignInTarget[],
  initial: PasswordsOffer,
): PasswordsOffer {
  const [offer, setOffer] = useState(initial)
  const [loadCount, setLoadCount] = useState(0)
  const load = useEffectEvent(() => passwordsOfferFor(targets))
  const key = JSON.stringify(targets)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` and `loadCount` ask again.
  useEffect(() => {
    let current = true
    void load().then((loaded) => {
      if (current) setOffer(loaded)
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
    const shown = () => {
      if (document.visibilityState === "visible") reload()
    }
    browser.storage.onChanged.addListener(changed)
    document.addEventListener("visibilitychange", shown)
    const stop = onVaultLock(reload)
    return () => {
      stop()
      document.removeEventListener("visibilitychange", shown)
      browser.storage.onChanged.removeListener(changed)
    }
  }, [])
  return offer
}
