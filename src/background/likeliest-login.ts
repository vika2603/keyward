import type { LoginSummary } from "@/lib/providers/types"
import type { VaultView } from "./api"
import type { LoginRef, RecentSignIn } from "./recent-usernames"

/** What speaks for a login on the page, the strongest first. */
const CHANGING = 0
const JUST_USED = 1
/** Shares its username with the account used on the step before, which may be any of its namesakes. */
const NAMESAKE = 2
const PINNED = 3
const UNKNOWN = 4

function rankOf(login: LoginSummary, recentName: string): number {
  if (login.changing) return CHANGING
  if (login.recent) return JUST_USED
  const sharesName =
    recentName !== "" && login.username.trim().toLowerCase() === recentName
  if (sharesName) return NAMESAKE
  return login.pinned ? PINNED : UNKNOWN
}

function rankedLogins(
  vaults: readonly VaultView[],
  recent: RecentSignIn | null,
) {
  const recentName = recent?.username.trim().toLowerCase() ?? ""
  return vaults
    .flatMap((vault) =>
      vault.logins.map((login) => ({
        vaultId: vault.id,
        loginId: login.id,
        rank: rankOf(login, recentName),
      })),
    )
    .sort((first, second) => first.rank - second.rank)
}

/**
 * The page's logins in the order the fill shortcut takes them: the likeliest first, whichever vault
 * keeps it, then the rest as they are listed.
 */
export function likeliestFirst(
  vaults: readonly VaultView[],
  recent: RecentSignIn | null,
): LoginRef[] {
  return rankedLogins(vaults, recent).map(({ vaultId, loginId }) => ({
    vaultId,
    loginId,
  }))
}

/** The ID of the login the page most likely wants; undefined when nothing speaks for one. */
export function likeliestLogin(
  vaults: readonly VaultView[],
  recent: RecentSignIn | null,
): string | undefined {
  const [first] = rankedLogins(vaults, recent)
  return first && first.rank < UNKNOWN ? first.loginId : undefined
}
