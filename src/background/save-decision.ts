import { type ActivityContext, diagnostics } from "@/lib/diagnostics"
import { errorCode } from "@/lib/error-code"
import type { VaultInfo } from "@/lib/providers/types"
import { type Settings, siteSettingsFor } from "@/lib/settings"
import { siteDomainOf } from "@/lib/site"
import type { VaultView } from "./api"
import { filledLoginMatching, isFilledPassword } from "./filled-logins"
import type { PromptSession } from "./overlays"
import { activeChange } from "./password-change"
import type { Providers } from "./providers"
import { promptTargets } from "./save-targets"

/** A login a vault keeps, which an update changes. */
export interface StoredLogin {
  vaultId: string
  loginId: string
}

/** A submitted login as the decision reads it. */
export interface Submission {
  /** Empty when the form named no account. */
  username: string
  password: string
  /** Whether the password was typed or generated as a new one. */
  isNewPassword: boolean
  /** The current password a change-password form submitted beside the new one; empty for none. */
  currentPassword: string
}

/** What a save prompt offers for a submission the ready vaults do not hold as it is. */
interface ReadyDecision {
  mode: "save" | "update"
  username: string
  password: string
  /** The logins to change, the primary one first; empty for a save. */
  updates: StoredLogin[]
}

/** How the ready vaults hold a submitted login, which decides what the prompt offers. */
type Holding =
  | {
      kind: "unchanged"
      reason:
        | "save.unchanged"
        | "save.appendedCode"
        | "save.unverified"
        | "save.readOnly"
    }
  | { kind: "changed"; logins: StoredLogin[] }
  | { kind: "missing" }

/** The submission a prompt session keeps, for deciding again once its vaults are ready. */
export function submissionOf(session: PromptSession): Submission {
  return {
    username: session.username,
    password: session.password,
    isNewPassword: session.newPassword === true,
    currentPassword: session.currentPassword ?? "",
  }
}

/** The username of the site's only saved account, for a change-password form that does not name it. */
async function onlyUsername(
  providers: Providers,
  page: URL,
  trace?: ActivityContext,
): Promise<string> {
  const names = new Set(
    (
      await providers.loginsForPage(
        page,
        { withoutCodes: true },
        trace?.parentId,
      )
    )
      .flatMap((vault) => vault.logins.map((login) => login.username))
      .filter(Boolean),
  )
  return names.size === 1 ? ([...names][0] ?? "") : ""
}

interface AccountMatch {
  username: string
  login: StoredLogin
}

/**
 * The logins with a username in the ready vaults' views whose saved password is `currentPassword`,
 * leaving out those Keyward may not change.
 */
async function loginsKeepingPassword(
  providers: Providers,
  pageViews: readonly VaultView[],
  readyIds: ReadonlySet<string>,
  page: URL,
  currentPassword: string,
  trace?: ActivityContext,
): Promise<AccountMatch[]> {
  const matches: AccountMatch[] = []
  for (const view of pageViews) {
    if (!readyIds.has(view.id)) continue
    const provider = providers.providerOf(view.id)
    // findExisting checks all matching items for each username.
    const usernames = new Set(view.logins.map((login) => login.username))
    for (const username of usernames) {
      if (!username) continue
      const existing = await provider
        .findExisting(view.id, page, username, currentPassword)
        .catch((error) => {
          trace?.log("save.lookupFailed", {
            kind: provider.kind,
            error: errorCode(error),
          })
          return null
        })
      if (existing?.samePassword === true && existing.editable !== false) {
        matches.push({
          username,
          login: { vaultId: view.id, loginId: existing.loginId },
        })
      }
    }
  }
  return matches
}

/**
 * Matches a change-password form's current password against the tab's recently filled login or
 * ready vaults' saved logins for the page, identifying the account even on multi-account sites.
 */
async function matchByCurrentPassword(
  providers: Providers,
  readyVaults: VaultInfo[],
  tabId: number,
  page: URL,
  currentPassword: string,
  trace?: ActivityContext,
): Promise<AccountMatch | null> {
  const site = siteDomainOf(page.hostname)
  const readyIds = new Set(readyVaults.map((vault) => vault.id))
  const pageViews = await providers.loginsForPage(
    page,
    { withoutCodes: true },
    trace?.parentId,
  )

  const filled = await filledLoginMatching(tabId, site, currentPassword)
  if (filled && readyIds.has(filled.vaultId)) {
    const view = pageViews.find((candidate) => candidate.id === filled.vaultId)
    const login = view?.logins.find(
      (candidate) => candidate.id === filled.loginId,
    )
    if (login) return { username: login.username, login: filled }
  }

  const matches = await loginsKeepingPassword(
    providers,
    pageViews,
    readyIds,
    page,
    currentPassword,
    trace,
  )
  return matches.length === 1 ? (matches[0] ?? null) : null
}

/**
 * Compares a submitted login with the vaults. It counts as unchanged when a vault has it with this
 * password, when a vault cannot tell and the password was not typed as a new one, or when the
 * vaults that have it are ones Keyward may not change, so it is neither updated nor saved a second
 * time. Apple Passwords does not reveal a password without Touch ID; a login Keyward filled in the
 * tab moments ago is compared with what it filled instead.
 */
async function holdingOf(
  providers: Providers,
  vaults: VaultInfo[],
  tabId: number,
  page: URL,
  account: string,
  password: string,
  isNewPassword: boolean,
  selected: StoredLogin | null,
  currentPassword: string,
  trace?: ActivityContext,
): Promise<Holding> {
  const site = siteDomainOf(page.hostname)
  const changed: StoredLogin[] = []
  let keptUnchangeable = false
  for (const vault of vaults) {
    const existing = await providers
      .providerOf(vault.id)
      .findExisting(vault.id, page, account, password, {
        loginId: selected?.vaultId === vault.id ? selected.loginId : undefined,
        currentPassword,
      })
      .catch((error) => {
        const code = errorCode(error)
        // Ambiguity is not evidence that the login is missing.
        if (code === "apple.passwordMismatch" || code === "ambiguousLogin")
          keptUnchangeable = true
        trace?.log("save.lookupFailed", { kind: vault.kind, error: code })
        return null
      })
    if (!existing) continue
    if (!isNewPassword && existing.appendedCode)
      return { kind: "unchanged", reason: "save.appendedCode" }
    const samePassword =
      existing.samePassword ??
      (await isFilledPassword(
        tabId,
        site,
        vault.id,
        existing.loginId,
        password,
      ))
    if (samePassword === true)
      return { kind: "unchanged", reason: "save.unchanged" }
    if (samePassword === undefined && !isNewPassword)
      return { kind: "unchanged", reason: "save.unverified" }
    if (existing.editable === false) {
      keptUnchangeable = true
      continue
    }
    changed.push({ vaultId: vault.id, loginId: existing.loginId })
  }
  if (changed.length > 0) return { kind: "changed", logins: changed }
  return keptUnchangeable
    ? { kind: "unchanged", reason: "save.readOnly" }
    : { kind: "missing" }
}

/**
 * The account a submission without a username is for, with the login a change-password form's
 * current password identified; null when no account can be told.
 */
async function unnamedAccount(
  providers: Providers,
  readyVaults: VaultInfo[],
  tabId: number,
  page: URL,
  submission: Submission,
  trace?: ActivityContext,
): Promise<{ username: string; matched: StoredLogin | null } | null> {
  const { isNewPassword, currentPassword } = submission
  // (-, P, -): password-only login without a username stays quiet.
  if (!isNewPassword) return null
  // (-, P, N): change-password form without a username field.
  let matched: StoredLogin | null = null
  if (currentPassword) {
    const found = await matchByCurrentPassword(
      providers,
      readyVaults,
      tabId,
      page,
      currentPassword,
      trace,
    )
    if (found?.username)
      return { username: found.username, matched: found.login }
    matched = found?.login ?? null
  }
  // (-, -, N) or fallback for (-, P, N): single saved account on this site.
  const username = await onlyUsername(providers, page, trace)
  return username ? { username, matched } : null
}

/**
 * Evaluates the (username, currentPassword, newPassword) matrix against ready vaults and settings.
 * Returns null when the login is unchanged, lacks an identifiable account, or prompts are disabled.
 */
export async function evaluateReadySubmission(
  providers: Providers,
  readyVaults: VaultInfo[],
  settings: Settings,
  tabId: number,
  page: URL,
  submission: Submission,
  trace = diagnostics.context(undefined, page.hostname),
): Promise<ReadyDecision | null> {
  const { password, isNewPassword, currentPassword } = submission
  if (
    !submission.username &&
    isNewPassword &&
    currentPassword &&
    currentPassword === password
  ) {
    trace?.log("save.sameInput")
    return null
  }
  const account = submission.username
    ? { username: submission.username, matched: null }
    : await unnamedAccount(
        providers,
        readyVaults,
        tabId,
        page,
        submission,
        trace,
      )
  if (!account) {
    trace?.log("save.noAccount")
    return null
  }

  // (U, P, N) where current and new passwords are equal: treat as a regular login check.
  const effectiveNewPassword =
    isNewPassword && (!currentPassword || currentPassword !== password)

  const change = effectiveNewPassword ? await activeChange(tabId, page) : null
  const selected =
    change ??
    account.matched ??
    (effectiveNewPassword && currentPassword
      ? await filledLoginMatching(
          tabId,
          siteDomainOf(page.hostname),
          currentPassword,
        )
      : null)
  const holding = await holdingOf(
    providers,
    readyVaults,
    tabId,
    page,
    account.username,
    password,
    effectiveNewPassword,
    selected,
    effectiveNewPassword ? currentPassword : "",
    trace,
  )
  if (holding.kind === "unchanged") {
    trace?.log(holding.reason)
    return null
  }
  let updates: StoredLogin[] = []
  if (holding.kind === "changed") updates = holding.logins
  else if (effectiveNewPassword && account.matched) updates = [account.matched]
  if (change && updates.length) {
    updates = updates.filter(
      (entry) =>
        entry.vaultId === change.vaultId && entry.loginId === change.loginId,
    )
    if (!updates.length) return null
  }
  const isUpdate = updates.length > 0
  const siteSettings = siteSettingsFor(settings, page.hostname)
  const userWantsPrompt = isUpdate
    ? siteSettings.askUpdate
    : siteSettings.askSave
  if (!userWantsPrompt) {
    trace?.log(isUpdate ? "save.updateOff" : "save.createOff")
    return null
  }
  if (!isUpdate && !(await promptTargets(providers, page)).length) {
    trace?.log("save.noTarget")
    return null
  }

  return {
    mode: isUpdate ? "update" : "save",
    username: account.username,
    password,
    updates,
  }
}
