import type { VaultView } from "@/background/api"
import { textMatchesQuery } from "@/lib/providers/bitwarden/decrypt"

/** The logins whose title, username or site match the menu's own filter; other vaults stay. */
export function vaultsMatchingFilter(
  vaults: readonly VaultView[],
  filter: string,
): VaultView[] {
  return vaults
    .map((vault) =>
      vault.status === "ready"
        ? {
            ...vault,
            logins: vault.logins.filter((login) =>
              textMatchesQuery(
                [login.title, login.username, login.host ?? ""].join("\n"),
                filter,
              ),
            ),
          }
        : vault,
    )
    .filter((vault) => vault.status !== "ready" || vault.logins.length > 0)
}

/** The ready vaults' logins whose username matches `query`, leaving out vaults with none. */
export function vaultsWithUsernames(
  vaults: readonly VaultView[],
  query: string,
): VaultView[] {
  return vaults.flatMap((vault) => {
    if (vault.status !== "ready" || vault.error) return []
    const logins = vault.logins.filter((login) =>
      textMatchesQuery(login.username, query),
    )
    return logins.length ? [{ ...vault, logins }] : []
  })
}

export function vaultOfLogin(
  vaults: readonly VaultView[],
  loginId: string,
): VaultView | undefined {
  return vaults.find((vault) =>
    vault.logins.some((login) => login.id === loginId),
  )
}
