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

/** History is shared across ports. Keep other services available for cycling. */
function portRank(login: LoginSummary, page: URL) {
  if (!login.port || login.host !== page.hostname) return 0
  return login.port === page.port ? 1 : -1
}

function rankedLogins(
  vaults: readonly VaultView[],
  recent: RecentSignIn | null,
  page: URL,
): { login: LoginRef; rank: number }[] {
  const recentName = recent?.username.trim().toLowerCase() ?? ""
  return vaults
    .flatMap((vault) =>
      vault.logins.map((login) => ({
        login: { vaultId: vault.id, loginId: login.id },
        service: portRank(login, page),
        rank: rankOf(login, recentName),
      })),
    )
    .sort(
      (first, second) =>
        second.service - first.service || first.rank - second.rank,
    )
}

/**
 * The page's logins in the order the fill shortcut takes them: the likeliest first, whichever vault
 * keeps it, then the rest as they are listed.
 */
export function likeliestFirst(
  vaults: readonly VaultView[],
  recent: RecentSignIn | null,
  page: URL,
): LoginRef[] {
  return rankedLogins(vaults, recent, page).map(({ login }) => login)
}

/** The login the page most likely wants; undefined when nothing speaks for one. */
export function likeliestLogin(
  vaults: readonly VaultView[],
  recent: RecentSignIn | null,
  page: URL,
): LoginRef | undefined {
  const [first] = rankedLogins(vaults, recent, page)
  return first && first.rank < UNKNOWN ? first.login : undefined
}
