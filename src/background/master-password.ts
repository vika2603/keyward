import { APPLE_VAULT_ID } from "@/lib/providers/apple/vault-id"
import type {
  AccountSummary,
  BitwardenProvider,
} from "@/lib/providers/bitwarden/bitwarden-provider"
import {
  type CustomEndpoints,
  isCloudServer,
  serverHost,
  serverUrls,
  webVaultUrl,
} from "@/lib/providers/bitwarden/server"
import {
  type LoginSummary,
  type ProviderKind,
  VaultError,
  type VaultInfo,
} from "@/lib/providers/types"
import { isHostOrSubdomain } from "@/lib/site"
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

/** A vault that may keep a login for an account's own sign-in once the user pairs it. */
export interface PairableVault {
  vaultId: string
  kind: ProviderKind
  /** The vault's label, as its `VaultInfo` gives it. */
  label: string
}

/** How Passwords stands for a first sign-in to a server. */
export type PasswordsAvailability =
  /** It lists the accounts it keeps for the server. */
  | "ready"
  /** It lists none until the user pairs it. */
  | "locked"
  /** It is off, cannot be reached, or may not be asked about this server. */
  | "off"

/** Whether a vault lists logins once the user pairs it; a one-time setup comes before any pairing. */
function awaitsPairing(vault: VaultInfo): boolean {
  return vault.status === "locked" && !vault.needsSetup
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
  const page = webVaultOf(account)
  const views = await providers.loginsForPage(page, {
    passive: true,
  })
  return views.flatMap((view) => {
    if (view.id === account.vaultId || view.status !== "ready") return []
    const login = view.logins.find(
      (candidate) =>
        candidate.username.trim().toLowerCase() === email &&
        // Passwords also lists sibling sites. Apply the same scope as first sign-in.
        (view.kind !== "apple" ||
          isSavedForServer(candidate, account.server, page)),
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
 * The vaults that may keep a login for the account's own sign-in but list none until the user pairs
 * them. Accounts of the account's own provider are left out: only their own master passwords open
 * them.
 */
export async function pairableMasterPasswordVaults(
  providers: Providers,
  account: AccountSummary,
): Promise<PairableVault[]> {
  const own = providers.providerOf(account.vaultId).kind
  const vaults = await providers.vaultsForPage(webVaultOf(account))
  return vaults
    .filter((vault) => vault.kind !== own && awaitsPairing(vault))
    .map(({ id, kind, label }) => ({ vaultId: id, kind, label }))
}

/**
 * Unlocks the account with the master password a vault keeps for it. The login must be one that
 * `masterPasswordLogins` gives now; its vault may ask the user before it gives the password, which
 * stays in the background.
 */
export async function unlockFromVault(
  providers: Providers,
  account: AccountSummary,
  vaultId: string,
  loginId: string,
): Promise<void> {
  const target = providers.providerOf(account.vaultId)
  if (!target.unlockVault) throw new VaultError("Unknown vault", "unknownVault")
  const check = target.unlockCheck?.(account.vaultId)
  const logins = await masterPasswordLogins(providers, account)
  const isKept = logins.some(
    (login) => login.vaultId === vaultId && login.loginId === loginId,
  )
  if (!isKept)
    throw new VaultError(
      "The vault keeps no login for this account",
      "notFound",
    )
  check?.()
  const { username, password } = await providers
    .providerOf(vaultId)
    .credential(vaultId, loginId, webVaultOf(account))
  if (username.trim().toLowerCase() !== account.email.trim().toLowerCase())
    throw new VaultError("The account changed", "notFound")
  if (!password) throw new VaultError("The login has no password", "noPassword")
  check?.()
  await target.unlockVault(account.vaultId, { masterPassword: password })
}

/** A new account has no trusted server record yet. Only use the web vault's own
 * HTTPS endpoints, or the built-in API and identity hosts of its cloud region. */
function passwordsTarget(server: string, endpoints?: CustomEndpoints) {
  const page = new URL(webVaultUrl(server))
  if (page.protocol !== "https:") return null
  const defaults = serverUrls(server)
  const resolved = serverUrls(server, endpoints)
  for (const field of ["api", "identity"] as const) {
    if (
      resolved[field] !== defaults[field] &&
      new URL(resolved[field]).origin !== page.origin
    )
      return null
  }
  return page
}

/**
 * Whether a login is saved for the server: for its web vault's own host, since Passwords also lists
 * logins of other hosts that share its parent domain, or anywhere on the domain of a cloud region,
 * which is Bitwarden's alone.
 */
function isSavedForServer(login: LoginSummary, server: string, page: URL) {
  const hosts = login.hosts ?? [login.host ?? ""]
  return hosts.some(
    (host) =>
      host.toLowerCase() === page.hostname ||
      (isCloudServer(server) && isHostOrSubdomain(host, serverHost(server))),
  )
}

/** How Passwords stands for a first sign-in to the server, which says whether pairing it may help. */
export async function passwordsAvailability(
  providers: Providers,
  server: string,
  endpoints?: CustomEndpoints,
): Promise<PasswordsAvailability> {
  const page = passwordsTarget(server, endpoints)
  if (!page) return "off"
  const vaults = await providers.vaultsForPage(page)
  const passwords = vaults.find((vault) => vault.id === APPLE_VAULT_ID)
  if (passwords?.status === "ready") return "ready"
  return passwords && awaitsPairing(passwords) ? "locked" : "off"
}

/**
 * The accounts Passwords keeps for signing in to a server, one for each email address. Of several
 * logins with one address the first is taken, as when it unlocks an account.
 */
export async function passwordsLogins(
  providers: Providers,
  server: string,
  endpoints?: CustomEndpoints,
) {
  const page = passwordsTarget(server, endpoints)
  if (!page) return []
  const vaults = await providers.vaultsForPage(page)
  if (
    !vaults.some(
      (vault) => vault.id === APPLE_VAULT_ID && vault.status === "ready",
    )
  )
    return []
  const apple = providers.providerOf(APPLE_VAULT_ID)
  const matches = await apple.logins(APPLE_VAULT_ID, page, {
    passive: true,
    withoutCodes: true,
  })
  const accounts = new Map<
    string,
    { loginId: string; email: string; host: string }
  >()
  for (const login of matches) {
    const email = login.username.trim()
    const key = email.toLowerCase()
    const isAccount =
      email.includes("@") && isSavedForServer(login, server, page)
    if (isAccount && !accounts.has(key))
      accounts.set(key, { loginId: login.id, email, host: page.host })
  }
  return [...accounts.values()]
}

/** Recheck the selected ID and destination immediately before asking macOS for a password. */
export async function signInFromPasswords(
  providers: Providers,
  bitwarden: Pick<BitwardenProvider, "signIn" | "signInOvertakenCheck">,
  server: string,
  endpoints: CustomEndpoints | undefined,
  loginId: string,
) {
  const throwIfOvertaken = bitwarden.signInOvertakenCheck()
  const page = passwordsTarget(server, endpoints)
  const choices = await passwordsLogins(providers, server, endpoints)
  const selected = choices.find((choice) => choice.loginId === loginId)
  if (!page || !selected)
    throw new VaultError("No matching Passwords account", "notFound")
  const credential = await providers
    .providerOf(APPLE_VAULT_ID)
    .credential(APPLE_VAULT_ID, loginId, page)
  if (credential.username.trim() !== selected.email)
    throw new VaultError("The account changed", "notFound")
  if (!credential.password)
    throw new VaultError("The login has no password", "noPassword")
  throwIfOvertaken()
  return bitwarden.signIn(
    server,
    { email: selected.email, password: credential.password },
    endpoints,
  )
}
