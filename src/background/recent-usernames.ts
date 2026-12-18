import { storage } from "wxt/utils/storage"
import type { LoginSummary } from "@/lib/providers/types"
import { serialQueue } from "@/lib/serial-queue"
import type { VaultView } from "./api"

/** A username typed on the first page of a two-step login is used for a password within this time. */
const USERNAME_TTL_MS = 5 * 60_000

/** A login of a vault, as the menu and fills name it. */
export interface LoginRef {
  vaultId: string
  loginId: string
}

/**
 * The account a tab signed in with on a site moments ago: the username, and the login Keyward
 * filled when it filled one. A username the user typed comes without a login.
 */
export interface RecentSignIn {
  username: string
  login?: LoginRef
}

/** The account each tab last signed in with, by tab ID, and the site it was for. */
type RememberedUsernames = Record<
  string,
  { site: string; username: string; login?: LoginRef; at: number }
>

const usernamesItem = storage.defineItem<RememberedUsernames>(
  "session:save.usernames",
  { fallback: {} },
)
/** Tabs change the stored map one at a time, so none overwrites another's username. */
const usernamesChange = serialQueue()

function changeUsernames(
  change: (usernames: RememberedUsernames) => RememberedUsernames,
): Promise<void> {
  return usernamesChange(async () =>
    usernamesItem.setValue(change(await usernamesItem.getValue())),
  )
}

function recentEntry(
  usernames: RememberedUsernames,
  tabId: number,
  site: string,
) {
  const entry = usernames[tabId]
  if (!entry || entry.site !== site || Date.now() - entry.at > USERNAME_TTL_MS)
    return null
  return entry
}

/** A site can format an international phone number between filling it and submitting step one.
 * Only compare formatting against an explicit selection, never across the vault's usernames. */
export function confirmsSelection(filled: string, submitted: string): boolean {
  if (filled.trim() === submitted.trim()) return true
  const compact = (value: string) => value.trim().replace(/[\s()-]/g, "")
  const phone = compact(filled)
  return /^\+[1-9]\d{6,14}$/.test(phone) && phone === compact(submitted)
}

/**
 * Remembers the username a tab last signed in with on a site, and the login Keyward filled for it
 * when there is one, for the steps that follow.
 */
export function rememberUsername(
  tabId: number,
  site: string,
  username: string,
  login?: LoginRef,
): Promise<void> {
  return changeUsernames((usernames) => {
    // A username-only submission can confirm a fill. Keep its exact vault and login ID
    // and the original expiry, even when several saved logins share that username.
    const previous = recentEntry(usernames, tabId, site)
    if (
      !login &&
      previous?.login &&
      confirmsSelection(previous.username, username)
    )
      return usernames
    return {
      ...usernames,
      [tabId]: { site, username, ...(login ? { login } : {}), at: Date.now() },
    }
  })
}

/**
 * The account the tab signed in with on `site` within the last five minutes; null after that, for
 * another site, or when none is remembered. It is kept in storage.session, so it survives the
 * service worker stopping but not the browser.
 */
export async function recallSignIn(
  tabId: number,
  site: string,
): Promise<RecentSignIn | null> {
  const entry = recentEntry(await usernamesItem.getValue(), tabId, site)
  if (!entry) return null
  return {
    username: entry.username,
    ...(entry.login ? { login: entry.login } : {}),
  }
}

/** The username of `recallSignIn`, under the same conditions. */
export async function recallUsername(
  tabId: number,
  site: string,
): Promise<string | null> {
  return (await recallSignIn(tabId, site))?.username ?? null
}

export function forgetUsername(tabId: number): Promise<void> {
  return changeUsernames(({ [tabId]: _forgotten, ...rest }) => rest)
}

/** Where a login goes in the menu after a sign-in: the login used, its namesakes, then the rest. */
const USED = 0
const NAMESAKE = 1
const OTHER = 2

/**
 * Puts the account this tab used on the site moments ago first, in its vault and among the vaults,
 * so it is the first one offered for the next step. Only a login known to be that account is
 * marked as just used: the one Keyward filled, or else the only login with the username. Logins
 * that share the username come next, unmarked, since any of them may be the one typed.
 */
export function markRecent(
  vaults: VaultView[],
  recent: RecentSignIn | null,
): VaultView[] {
  if (!recent) return vaults
  const name = recent.username.trim().toLowerCase()
  const filled = recent.login
  const isFilled = (vaultId: string, login: LoginSummary) =>
    filled?.vaultId === vaultId && filled.loginId === login.id
  const sharesName = (login: LoginSummary) =>
    name !== "" && login.username.trim().toLowerCase() === name
  const filledListed = vaults.some((vault) =>
    vault.logins.some((login) => isFilled(vault.id, login)),
  )
  const namesakes = vaults.flatMap((vault) => vault.logins.filter(sharesName))
  const rankOf = (vaultId: string, login: LoginSummary): number => {
    const used = filledListed
      ? isFilled(vaultId, login)
      : namesakes.length === 1 && sharesName(login)
    if (used) return USED
    return sharesName(login) ? NAMESAKE : OTHER
  }

  const ranked = vaults.map((vault) => {
    const logins = vault.logins.map((login) => {
      const rank = rankOf(vault.id, login)
      return { login: rank === USED ? { ...login, recent: true } : login, rank }
    })
    const sorted = [...logins].sort((first, second) => first.rank - second.rank)
    return {
      vault: { ...vault, logins: sorted.map((entry) => entry.login) },
      rank: Math.min(OTHER, ...logins.map((entry) => entry.rank)),
    }
  })
  return [...ranked]
    .sort((first, second) => first.rank - second.rank)
    .map((entry) => entry.vault)
}
