import type {
  AccountSummary,
  BitwardenProvider,
} from "@/lib/providers/bitwarden/bitwarden-provider"
import { webVaultUrl } from "@/lib/providers/bitwarden/server"
import { type ProviderKind, VaultError } from "@/lib/providers/types"
import type { Providers } from "./providers"

/**
 * A login another vault keeps for a Bitwarden account's own sign-in: saved for the account's web
 * vault under the account's email address, so its password is the account's master password.
 */
export interface MasterPasswordLogin {
  vaultId: string
  loginId: string
  kind: ProviderKind
  /** The vault's label, as its `VaultInfo` gives it. */
  label: string
}

/** The page a login for the account itself is saved for. */
function webVaultOf(account: AccountSummary): URL {
  return new URL(webVaultUrl(account.server))
}

/**
 * The logins that ready vaults keep for the account's own sign-in, one for each vault. A vault
 * that is not open lists none, and neither does the account's own, which only the password asked
 * for opens.
 */
export async function masterPasswordLogins(
  providers: Providers,
  account: AccountSummary,
): Promise<MasterPasswordLogin[]> {
  const email = account.email.trim().toLowerCase()
  if (!email) return []
  const views = await providers.loginsForPage(webVaultOf(account), {
    passive: true,
  })
  return views.flatMap((view) => {
    if (view.id === account.vaultId || view.status !== "ready") return []
    const login = view.logins.find(
      (candidate) => candidate.username.trim().toLowerCase() === email,
    )
    if (!login) return []
    return [
      {
        vaultId: view.id,
        loginId: login.id,
        kind: view.kind,
        label: view.label,
      },
    ]
  })
}

/**
 * Unlocks the account with the master password a vault keeps for it. The login must be one that
 * `masterPasswordLogins` gives now; its vault may ask the user before it gives the password, which
 * stays in the background.
 */
export async function unlockFromVault(
  providers: Providers,
  bitwarden: Pick<BitwardenProvider, "unlock">,
  account: AccountSummary,
  vaultId: string,
  loginId: string,
): Promise<void> {
  const logins = await masterPasswordLogins(providers, account)
  const isKept = logins.some(
    (login) => login.vaultId === vaultId && login.loginId === loginId,
  )
  if (!isKept)
    throw new VaultError(
      "The vault keeps no login for this account",
      "notFound",
    )
  const { password } = await providers
    .providerOf(vaultId)
    .credential(vaultId, loginId, webVaultOf(account))
  if (!password) throw new VaultError("The login has no password", "noPassword")
  await bitwarden.unlock(account.id, password)
}
