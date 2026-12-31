import { APPLE_VAULT_ID } from "@/lib/providers/apple/vault-id"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import {
  type CustomEndpoints,
  isCloudServer,
  serverHost,
  serverUrls,
  webVaultUrl,
} from "@/lib/providers/bitwarden/server"
import type { SignInFlow } from "@/lib/providers/bitwarden/sign-in"
import {
  type LoginSummary,
  type ProviderKind,
  VaultError,
  type VaultInfo,
} from "@/lib/providers/types"
import { isHostOrSubdomain } from "@/lib/site"
import { parentArg } from "@/lib/trace-method"
import { VaultQueries } from "./match-trace"
import type { Providers } from "./providers"
import { withSitePins } from "./site-pins"
import { VaultSteps } from "./vault-step"

/**
 * A login another vault keeps for a Bitwarden account's own sign-in: saved for the account's web
 * vault under the account's email address, so its password is the account's master password.
 */
export interface MasterPasswordLogin {
  vaultId: string
  title?: string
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

/** Email identifies the account, not the saved item. Only namesakes need a service label. */
function signInChoices(
  logins: LoginSummary[],
  kind: ProviderKind,
  server: string,
  page: URL,
) {
  const eligible = new Map<string, LoginSummary>()
  for (const login of logins) {
    if (!login.username.includes("@") || login.canReadPassword === false)
      continue
    if (kind === "apple" && !isSavedForServer(login, server, page)) continue
    if (!eligible.has(login.id)) eligible.set(login.id, login)
  }
  const emailOf = (login: LoginSummary) => login.username.trim().toLowerCase()
  const titles = new Map<string, string>()
  for (const group of Map.groupBy(eligible.values(), emailOf).values()) {
    if (group.length < 2) continue
    const label = (login: LoginSummary) =>
      login.nickname?.trim() || login.title.trim() || login.host || page.host
    for (const [title, matches] of Map.groupBy(group, label)) {
      // Keep the provider's ranking, but make any fallback numbers independent of it.
      const ids = matches.map((login) => login.id).sort()
      for (const [index, id] of ids.entries())
        titles.set(id, ids.length === 1 ? title : `#${index + 1} · ${title}`)
    }
  }
  return Array.from(eligible.values(), (login) => ({
    loginId: login.id,
    email: login.username.trim(),
    host: page.host,
    ...(titles.has(login.id) && { title: titles.get(login.id) }),
  }))
}

/** Ready vaults other than the one being unlocked may each offer several logins. */
export async function masterPasswordLogins(
  providers: Providers,
  account: AccountSummary,
  parentId?: number,
): Promise<MasterPasswordLogin[]> {
  const email = account.email.trim().toLowerCase()
  if (!email) return []
  const page = webVaultOf(account)
  const views = await providers.loginsForPage(
    page,
    { passive: true },
    ...parentArg(parentId),
  )
  return views.flatMap((view) => {
    if (view.id === account.vaultId || view.status !== "ready") return []
    return signInChoices(view.logins, view.kind, account.server, page)
      .filter((choice) => choice.email.toLowerCase() === email)
      .map(({ loginId, title }) => ({
        vaultId: view.id,
        loginId,
        kind: view.kind,
        label: view.label,
        ...(title && { title }),
      }))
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
  parentId?: number,
): Promise<void> {
  const target = providers.providerOf(account.vaultId)
  if (!target.unlockVault) throw new VaultError("Unknown vault", "unknownVault")
  const check = target.unlockCheck?.(account.vaultId)
  const logins = await masterPasswordLogins(providers, account, parentId)
  const isKept = logins.some(
    (login) => login.vaultId === vaultId && login.loginId === loginId,
  )
  if (!isKept)
    throw new VaultError(
      "The vault keeps no login for this account",
      "notFound",
    )
  check?.()
  const { username, password } = await new VaultSteps(
    providers.providerOf(vaultId),
    vaultId,
    parentId,
  ).readCredential(loginId, webVaultOf(account))
  if (username.trim().toLowerCase() !== account.email.trim().toLowerCase())
    throw new VaultError("The account changed", "notFound")
  if (!password) throw new VaultError("The login has no password", "noPassword")
  check?.()
  await target.unlockVault(
    account.vaultId,
    { masterPassword: password },
    ...parentArg(parentId),
  )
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

/** List only Apple Passwords for first sign-in, with the same ranking as unlock. */
export async function passwordsLogins(
  providers: Providers,
  server: string,
  endpoints?: CustomEndpoints,
  parentId?: number,
) {
  const page = passwordsTarget(server, endpoints)
  if (!page) return []
  const vaults = await providers.vaultsForPage(page)
  const vault = vaults.find((candidate) => candidate.id === APPLE_VAULT_ID)
  if (vault?.status !== "ready") return []
  const apple = providers.providerOf(APPLE_VAULT_ID)
  const matches = await new VaultQueries(parentId).lookup(
    apple,
    APPLE_VAULT_ID,
    page,
    {
      passive: true,
      withoutCodes: true,
    },
  )
  const [ranked] = await withSitePins(
    [{ ...vault, logins: matches }],
    page.hostname,
  )
  return signInChoices(ranked?.logins ?? [], "apple", server, page)
}

/** Recheck the selected ID and destination immediately before asking macOS for a password. */
export async function signInFromPasswords(
  providers: Providers,
  signInFlow: Pick<SignInFlow, "signIn" | "overtakenCheck">,
  server: string,
  endpoints: CustomEndpoints | undefined,
  loginId: string,
  parentId?: number,
) {
  const throwIfOvertaken = signInFlow.overtakenCheck()
  const page = passwordsTarget(server, endpoints)
  const choices = await passwordsLogins(providers, server, endpoints, parentId)
  const selected = choices.find((choice) => choice.loginId === loginId)
  if (!page || !selected)
    throw new VaultError("No matching Passwords account", "notFound")
  const credential = await new VaultSteps(
    providers.providerOf(APPLE_VAULT_ID),
    APPLE_VAULT_ID,
    parentId,
  ).readCredential(loginId, page)
  if (credential.username.trim() !== selected.email)
    throw new VaultError("The account changed", "notFound")
  if (!credential.password)
    throw new VaultError("The login has no password", "noPassword")
  throwIfOvertaken()
  return signInFlow.signIn(
    server,
    { email: selected.email, password: credential.password },
    endpoints,
    ...parentArg(parentId),
  )
}
