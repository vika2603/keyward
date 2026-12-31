import { hasAppendedCode } from "@/lib/appended-code"
import { isStringArray } from "@/lib/guards"
import { uriMatches } from "@/lib/matching"
import type * as Passkeys from "@/lib/passkeys/types"
import {
  assertPasskeyCredential,
  createPasskeyCredential,
  credentialIdBase64Url,
} from "@/lib/passkeys/webauthn"
import { serialQueue } from "@/lib/serial-queue"
import { getSettings, MatchType, siteSettingsFor } from "@/lib/settings"
import { savedWebUrl } from "@/lib/site"
import { oneTimeCode } from "@/lib/totp"
import { traceStep } from "@/lib/trace-method"
import type { SecurityAuditReport } from "../audit"
import type { ProviderArgs } from "../types"
import * as Model from "../types"
import { AccountSessions, apiOf } from "./account-session"
import {
  loadAccounts,
  loadSession,
  loadSyncState,
  type StoredAccount,
  updateAccount,
} from "./account-store"
import { advancedSearch } from "./advanced-search"
import { type BitwardenApi, NetworkError, valueAt } from "./api"
import { runSecurityAudit } from "./audit"
import type { VaultCrypto } from "./crypto"
import {
  decryptDetails,
  decryptFido2Credentials,
  decryptPassword,
  decryptPasswordHistory,
  decryptRecord,
  decryptTotp,
  type LoginItem,
} from "./decrypt"
import { credentialOf, loginDetailsOf, noteDetailsOf } from "./item-details"
import {
  accountLabelLines,
  editableLoginOf,
  editableNoteOf,
  isEditable,
  loginChanges,
  newItemTarget,
  noteChanges,
  noteSummaryOf,
  refuseEdit,
  refuseReprompt,
  requireCodeKey,
  requireFolder,
  sameRecord,
  searchSummaryOf,
  summaryOf,
  unreadableCodeKey,
} from "./item-helpers"
import { cipherFor, findLogin, findNote, isNoteId } from "./item-lookup"
import {
  type PersonalChange,
  personalFields,
  prepareCollectionChange,
} from "./item-organization"
import { type ItemOutcome, savedItem } from "./item-outcomes"
import { itemSearch } from "./item-search"
import {
  collectVaultPasskeys,
  hasExcludedPasskey,
  passkeySaveTarget,
  passkeyVaults,
} from "./passkeys"
import { grantPass, withPass } from "./reprompt-passes"
import {
  cloneCipherRequest,
  type ItemChange,
  itemUpdateRequest,
  newLoginRequest,
  newNoteRequest,
} from "./requests"
import { createUnlessStored } from "./save-attempts"
import { type CustomEndpoints, webVaultUrl } from "./server"
import { SignInFlow } from "./sign-in"
import { type UriMatcherFactory, type Vault, VaultCache } from "./vault-cache"
import { accountIdOfVault, isBitwardenVault, vaultIdOf } from "./vault-id"

export type { PendingSignInView, SignInOutcome } from "./sign-in"

type ItemAction = "archive" | "unarchive" | "restore" | "trash" | "purge"

const matchRules = {
  [MatchType.Domain]: ["domain", "domainMatches"],
  [MatchType.Host]: ["host", "hostMatches"],
  [MatchType.StartsWith]: ["prefix", "prefixMatches"],
  [MatchType.Exact]: ["exact", "exactMatches"],
  [MatchType.RegularExpression]: ["regex", "regexMatches"],
  [MatchType.Never]: ["never", undefined],
} as const

export interface AccountSummary {
  id: string
  vaultId: string
  email: string
  server: string
  /** The separate API and identity addresses of a self-hosted server, when it has them. */
  endpoints?: CustomEndpoints
  /** The name the user gave the account; empty when there is none. */
  name: string
  /** What the interface calls the account: its name, else its email address. */
  label: string
  /** The label's parts, for rows that show them on lines of their own. */
  labelLines: string[]
  unlocked: boolean
  /** When the account's items were last fetched from its server, while it is unlocked. */
  syncedAt?: number
  syncVersion?: string
}

/** What a request that changes the vault gets: the account's API, a fresh token and the account. */
interface WriteAccess {
  api: BitwardenApi
  accessToken: string
  account: StoredAccount
}

interface NewItem {
  target?: Pick<Model.ItemGrouping, "organizationId" | "collectionIds">
  request(userId: string): Record<string, unknown>
}

/** Refuses a vault that is not one of `within`, the vaults the page's site rules allow. */
function requireWithin(
  vaultId: string,
  within: readonly Model.VaultInfo[],
): void {
  if (!within.some((vault) => vault.id === vaultId))
    throw new Model.VaultError(
      "The vault does not serve this site",
      "unknownVault",
    )
}

/** Whether the vault's item with this ID has this password. */
function hasPassword(vault: Vault, itemId: string, password: string): boolean {
  const cipher = cipherFor(vault.ciphers, itemId)
  return (
    cipher !== undefined && decryptPassword(cipher, vault.keys) === password
  )
}

function matchesNote(
  vault: Vault,
  noteId: string,
  note: Model.EditableNote,
): boolean {
  const cipher = cipherFor(vault.noteCiphers, noteId)
  return (
    cipher !== undefined &&
    decryptDetails(cipher, vault.keys).notes === note.text &&
    sameRecord(decryptRecord(cipher, vault.keys), note.record)
  )
}

/** An account keeps every field of a login, its passkeys too, and any number of logins per site. */
export const BITWARDEN_TRAITS: Model.VaultTraits = {
  keepsLoginDetails: true,
  keepsPasskeys: true,
  needsUsernameAndSite: false,
  needsPassword: false,
  replacesExisting: false,
  confirmsWithSystem: false,
}

/**
 * Accounts of Bitwarden-compatible servers, any number signed in at once. Each account is a vault
 * of its own and is locked or unlocked on its own; unlocking one never locks another.
 */
export class BitwardenProvider implements Model.VaultProvider {
  readonly kind = "bitwarden" as const
  readonly traits = BITWARDEN_TRAITS

  get webAuthn(): Model.VaultPasskeys {
    return this
  }

  get idleLock(): Model.IdleLock {
    return this
  }

  private readonly listeners = new Set<(lockedVaultId?: string) => void>()
  private readonly sessions: AccountSessions
  private readonly cache: VaultCache
  readonly signInFlow: SignInFlow

  constructor(loadCrypto: () => Promise<VaultCrypto>) {
    this.sessions = new AccountSessions(loadCrypto, (accountId) =>
      this.cache.forget(accountId),
    )
    this.cache = new VaultCache(this.sessions, loadCrypto, () => this.changed())
    this.signInFlow = new SignInFlow(
      loadCrypto,
      async (server, endpoints, credentials, parentId) => {
        const id = await this.sessions.establish(
          server,
          endpoints,
          credentials,
          parentId,
        )
        this.changed()
        await this.cache.sync(id, undefined, parentId).catch(() => {})
        return id
      },
    )
  }

  ownsVault(vaultId: string): boolean {
    return isBitwardenVault(vaultId)
  }

  /** Calls `listener` after an account is unlocked, locked or synced. */
  onChange(listener: (lockedVaultId?: string) => void): void {
    this.listeners.add(listener)
  }

  private changed(lockedVaultId?: string): void {
    for (const listener of this.listeners) listener(lockedVaultId)
  }

  async accounts(): Promise<AccountSummary[]> {
    const accounts = await loadAccounts()
    return Promise.all(
      accounts.map(async (account) => {
        const labelLines = accountLabelLines(account, accounts)
        const sync = await loadSyncState(account.id)
        return {
          id: account.id,
          vaultId: vaultIdOf(account.id),
          email: account.email,
          server: account.server,
          endpoints: account.endpoints,
          name: account.name ?? "",
          label: labelLines.join(" · "),
          labelLines,
          unlocked: (await loadSession(account.id)) !== null,
          syncedAt: sync?.syncedAt,
          syncVersion: sync?.version,
        }
      }),
    )
  }

  async vaults(): Promise<Model.VaultInfo[]> {
    return (await this.accounts()).map((account) => ({
      id: account.vaultId,
      kind: "bitwarden",
      label: account.label,
      labelLines: account.labelLines,
      status: account.unlocked ? "ready" : "locked",
      syncVersion: account.unlocked ? account.syncVersion : undefined,
      syncError: account.unlocked
        ? this.cache.syncError(account.id)
        : undefined,
      confirmsWithSystem: this.traits.confirmsWithSystem,
    }))
  }

  /** Gives an account the name the interface shows for it; an empty name goes back to the email. */
  async renameAccount(accountId: string, name: string): Promise<void> {
    const trimmed = name.trim()
    await updateAccount(accountId, (account) => ({ ...account, name: trimmed }))
    this.changed()
  }

  unlockCheck(vaultId: string): () => void {
    return this.sessions.accessCheck(accountIdOfVault(vaultId))
  }

  unlockVault(
    ...[vaultId, unlock, parentId]: ProviderArgs<"unlockVault">
  ): Promise<void> {
    const accountId = accountIdOfVault(vaultId)
    if ("masterPassword" in unlock)
      return this.unlock(accountId, unlock.masterPassword, parentId)
    const { credentialId, prfOutput } = unlock.passkey
    return this.unlockWithPasskey(accountId, credentialId, prfOutput, parentId)
  }

  vaultUnlockRequest(
    vaultId: string,
  ): Promise<Model.PasskeyUnlockRequest | null> {
    return this.passkeyUnlock(accountIdOfVault(vaultId))
  }

  /** Unlocks one account with its master password; other accounts keep their state. */
  @traceStep("account.unlock", { parent: 2 })
  async unlock(
    accountId: string,
    password: string,
    parentId?: number,
  ): Promise<void> {
    await this.sessions.unlock(accountId, password)
    this.changed()
    void this.cache.sync(accountId, undefined, parentId).catch(() => {})
  }

  /** What a page needs to ask for a passkey that unlocks the account; null when it has none. */
  async passkeyUnlock(
    accountId: string,
  ): Promise<Model.PasskeyUnlockRequest | null> {
    const account = await this.sessions.account(accountId)
    const options = await this.sessions.unlockPasskeys(accountId)
    if (!options.length) return null
    return {
      rpId: new URL(webVaultUrl(account.server)).hostname,
      credentialIds: options.map((option) => option.credentialId),
    }
  }

  /** Unlocks one account with a passkey's PRF output; other accounts keep their state. */
  @traceStep("account.unlockWithPasskey", { parent: 3 })
  async unlockWithPasskey(
    accountId: string,
    credentialId: string,
    prfOutput: Uint8Array<ArrayBuffer> | null,
    parentId?: number,
  ): Promise<void> {
    await this.sessions.unlockWithPasskey(accountId, credentialId, prfOutput)
    this.changed()
    void this.cache.sync(accountId, undefined, parentId).catch(() => {})
  }

  @traceStep("account.lock", { parent: 1 })
  async lock(vaultId: string, _parentId?: number): Promise<void> {
    await this.sessions.lock(accountIdOfVault(vaultId))
    this.changed(vaultId)
  }

  @traceStep("account.lockAll", { parent: 0 })
  async lockAll(_parentId?: number): Promise<void> {
    for (const account of await loadAccounts()) {
      await this.sessions.lock(account.id)
      this.changed(vaultIdOf(account.id))
    }
  }

  @traceStep("account.signOut", { parent: 1 })
  async signOut(accountId: string, _parentId?: number): Promise<void> {
    await this.sessions.signOut(accountId)
    this.changed(vaultIdOf(accountId))
  }

  /** Locks accounts that have not been used for `minutes`. */
  async lockIdle(minutes: number): Promise<void> {
    for (const accountId of await this.sessions.idleAccounts(minutes)) {
      await this.sessions.lock(accountId)
      this.changed(vaultIdOf(accountId))
    }
  }

  /** When `lockIdle(minutes)` will next find an account to lock; null while none is unlocked. */
  nextIdleLockAt(minutes: number): Promise<number | null> {
    return this.sessions.nextIdleAt(minutes)
  }

  sync(accountId: string, parentId?: number): Promise<void> {
    return this.cache.sync(accountId, undefined, parentId)
  }

  /**
   * Refreshes every unlocked account at once, so a server that does not answer holds up no other
   * account. Throws the first failure in account order once all have finished.
   */
  @traceStep("account.syncAll", { parent: 0 })
  async syncAll(parentId?: number): Promise<void> {
    const accounts = await loadAccounts()
    const results = await Promise.allSettled(
      accounts.map(async (account) => {
        if (!(await loadSession(account.id))) return
        await this.sync(account.id, parentId)
      }),
    )
    const failure = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    )
    if (failure) throw failure.reason
  }

  private vaultOf(vaultId: string, parentId?: number): Promise<Vault> {
    return this.cache.vault(accountIdOfVault(vaultId), false, parentId)
  }

  /**
   * Opens an item that asks for the master password again, for a few minutes, once the password
   * proves right. The password is checked here as an unlock checks it; nothing is sent anywhere.
   */
  @traceStep("account.passReprompt", { parent: 3 })
  async passReprompt(
    ...[vaultId, itemId, password, parentId]: ProviderArgs<"passReprompt">
  ): Promise<void> {
    const accountId = accountIdOfVault(vaultId)
    const { items, notes, trashed, archived } = await this.vaultOf(
      vaultId,
      parentId,
    )
    const hasItem = (item: { id: string }) => item.id === itemId
    if (![items, notes, trashed, archived].some((list) => list.some(hasItem)))
      throw new Model.VaultError("Unknown item", "notFound")
    await this.sessions.verifyMasterPassword(
      await this.sessions.account(accountId),
      password,
    )
    // Deriving the key takes a moment; a lock in that time must not be followed by a pass.
    await this.sessions.unlockedSession(accountId)
    await grantPass(vaultId, itemId)
  }

  /**
   * Runs a request that changes the vault, then brings the stored items up to date so lists show
   * the change: from what the request did to one item, or with a sync when it returns null.
   */
  @traceStep("account.write", { parent: 2 })
  private async write(
    vaultId: string,
    send: (access: WriteAccess) => Promise<ItemOutcome | null>,
    parentId?: number,
  ): Promise<void> {
    const accountId = accountIdOfVault(vaultId)
    const account = await this.sessions.account(accountId)
    const outcome = await send({
      api: apiOf(account, parentId),
      accessToken: await this.sessions.accessToken(account, parentId),
      account,
    })
    await this.cache.applyChange(accountId, outcome, parentId)
  }

  /** The first saved address accepted by the site's match rule. */
  private async pageMatcher(
    page: URL,
    trace?: Model.ListOptions["trace"],
    checks?: Map<MatchType, number>,
  ): Promise<UriMatcherFactory> {
    const settings = await getSettings()
    const { defaultMatch } = siteSettingsFor(settings, page.hostname)
    return (vaultDomains) => {
      let portMismatch = false
      const options: Parameters<typeof uriMatches>[3] = {
        defaultMatch,
        equivalentDomains: [...settings.equivalentDomains, ...vaultDomains],
      }
      if (trace) {
        options.onPortMismatch = () => {
          portMismatch = true
        }
        trace.result.defaultMatch = defaultMatch
        trace.result.equivalentGroups = options.equivalentDomains.length
      }
      return (uris) => {
        portMismatch = false
        const address = uris.find(({ uri, match }) => {
          if (checks) {
            const rule = match ?? defaultMatch
            checks.set(rule, (checks.get(rule) ?? 0) + 1)
          }
          return uriMatches(uri, match, page, options)
        })
        if (!address) {
          // Count each missed login once. A later matching URI cancels an earlier port miss.
          if (trace) {
            const result = trace.result
            if (!uris.length)
              result.noAddresses = Number(result.noAddresses ?? 0) + 1
            else if (portMismatch)
              result.portMismatches = Number(result.portMismatches ?? 0) + 1
            else if (
              uris.every(
                ({ match }) => (match ?? defaultMatch) === MatchType.Never,
              )
            )
              result.disabledLogins = Number(result.disabledLogins ?? 0) + 1
          }
          return undefined
        }
        return { uri: address.uri, match: address.match ?? defaultMatch }
      }
    }
  }

  /** The vault's logins for the page, by their saved addresses and the site's match rule. */
  private async matching(
    vaultId: string,
    page: URL,
    parentId?: number,
  ): Promise<{ vault: Vault; items: LoginItem[] }> {
    const vault = await this.vaultOf(vaultId, parentId)
    const matches = (await this.pageMatcher(page))(vault.equivalentDomains)
    const items = vault.items.filter((item) => matches(item.uris))
    return { vault, items }
  }

  async logins(
    ...[vaultId, page, options]: ProviderArgs<"logins">
  ): Promise<Model.LoginSummary[]> {
    const trace = options?.trace
    // Count evaluations in the existing short-circuit pass. Never log saved URIs.
    const checks = trace?.detail ? new Map<MatchType, number>() : undefined
    const matches = await this.cache.matchingLogins(
      accountIdOfVault(vaultId),
      options?.passive ?? false,
      await this.pageMatcher(page, trace, checks),
      trace,
    )
    const logins = matches.map(({ item, address }) => {
      // Count only the first matching address of each successfully read login.
      if (trace && address.match !== null) {
        const [, key] = matchRules[address.match]
        if (key) trace.result[key] = Number(trace.result[key] ?? 0) + 1
      }
      // A regular expression isn't a saved hostname.
      const regex = address.match === MatchType.RegularExpression
      const summary = summaryOf({ ...item, uris: regex ? [] : [address] })
      const port = !regex && savedWebUrl(address.uri)?.port
      if (port) summary.port = port
      return summary
    })
    if (checks && trace?.detail) {
      for (const [rule, count] of checks) {
        const [matchRule, key] = matchRules[rule]
        trace.detail.log("match.rule", {
          matchRule,
          checks: count,
          matches: key ? (trace.result[key] ?? 0) : 0,
        })
      }
    }
    return logins
  }

  async search(
    ...[vaultId, query, trace]: ProviderArgs<"search">
  ): Promise<Model.SearchResults> {
    const vault = await this.vaultOf(vaultId, trace?.id)
    if (query.startsWith(">"))
      return advancedSearch(vault, query.slice(1).trim())
    const { items, notes, groups } = vault
    const search = itemSearch(groups.folders, query)
    const logins = search(items).map(searchSummaryOf)
    try {
      return { logins, notes: search(notes).map(noteSummaryOf) }
    } catch {
      // A malformed note should not discard the logins already found.
      return { logins }
    }
  }

  /** Every login and note of the account, as the popup lists them when browsing the vault. */
  async allItems(
    vaultId: string,
    parentId?: number,
  ): Promise<Model.VaultContents> {
    const { items, notes, groups, trashed, archived } = await this.vaultOf(
      vaultId,
      parentId,
    )
    return {
      logins: items.map(summaryOf),
      notes: notes.map(noteSummaryOf),
      groups,
      trashed,
      archived,
    }
  }

  @traceStep("account.noteEntry", { parent: 2 })
  private async noteEntry(vaultId: string, noteId: string, parentId?: number) {
    const vault = await this.vaultOf(vaultId, parentId)
    const { item: note, cipher } = findNote(vault, noteId)
    return { vault, note: await withPass(vaultId, note), cipher }
  }

  /** Resolve the item kind and its contents from the same vault snapshot. */
  private async anyItem(...[vaultId, itemId, parentId]: Model.ItemRef) {
    const vault = await this.vaultOf(vaultId, parentId)
    const { item, cipher } = isNoteId(vault, itemId)
      ? findNote(vault, itemId)
      : findLogin(vault, itemId)
    return { vault, item: await withPass(vaultId, item), cipher }
  }

  async note(...ref: Model.ItemRef): Promise<Model.NoteDetails> {
    const { vault, note, cipher } = await this.noteEntry(...ref)
    return noteDetailsOf(vault, note, cipher)
  }

  private async noteForEdit(...ref: Model.ItemRef) {
    const { vault, note, cipher } = await this.noteEntry(...ref)
    refuseEdit(note, cipher)
    return { vault, cipher, current: editableNoteOf(vault.keys, note, cipher) }
  }

  async editableNote(...ref: Model.ItemRef): Promise<Model.EditableNote> {
    return (await this.noteForEdit(...ref)).current
  }

  async saveNote(
    ...[vaultId, note, attempt, parentId]: ProviderArgs<"saveNote">
  ): Promise<void> {
    const { keys, groups } = await this.vaultOf(vaultId, parentId)
    const target = newItemTarget(groups, note)
    return this.saveNewItem(
      vaultId,
      attempt,
      {
        target,
        request: (userId) =>
          newNoteRequest({ ...note, ...target }, keys, userId),
        copies: (id) => this.storedNoteCopies(vaultId, note, id),
      },
      parentId,
    )
  }

  /** IDs of the vault's notes with the note's name and text. */
  private async storedNoteCopies(
    vaultId: string,
    note: Model.EditableNote,
    parentId?: number,
  ): Promise<string[]> {
    const vault = await this.vaultOf(vaultId, parentId)
    return vault.notes
      .filter(
        (candidate) =>
          candidate.name === note.name &&
          candidate.recordKind === note.record?.kind &&
          matchesNote(vault, candidate.id, note),
      )
      .map((candidate) => candidate.id)
  }

  /** Saves the parts of the note that differ from what is saved. */
  async editNote(
    ...[vaultId, noteId, next, parentId]: ProviderArgs<"editNote">
  ): Promise<void> {
    const entry = await this.noteForEdit(vaultId, noteId, parentId)
    const changed = noteChanges(entry.current, next, entry.vault.groups)
    await this.change(vaultId, entry, changed, parentId)
  }

  /**
   * A login with its encrypted item. With a page, only an active login of that page is found;
   * without one, any login of the vault (trashed ones included), for Keyward's own views.
   */
  @traceStep("account.pageItem", { parent: 3 })
  private async pageItem(
    ...[vaultId, loginId, page, parentId]: ProviderArgs<"details">
  ) {
    if (page) {
      const { vault, items } = await this.matching(vaultId, page, parentId)
      const item = items.find((candidate) => candidate.id === loginId)
      const cipher = cipherFor(vault.ciphers, loginId)
      if (!item || !cipher)
        throw new Model.VaultError(
          "The login does not match this page",
          "notFound",
        )
      return { vault, item: await withPass(vaultId, item), cipher }
    }
    const vault = await this.vaultOf(vaultId, parentId)
    const { item, cipher } = findLogin(vault, loginId)
    return { vault, item: await withPass(vaultId, item), cipher }
  }

  async credential(
    ...[vaultId, loginId, page, trace]: ProviderArgs<"credential">
  ): Promise<Model.Credential> {
    const { vault, item, cipher } = await this.pageItem(
      vaultId,
      loginId,
      page,
      trace?.id,
    )
    return credentialOf(vault, item, cipher, page)
  }

  async details(...ref: ProviderArgs<"details">): Promise<Model.LoginDetails> {
    const { vault, item, cipher } = await this.pageItem(...ref)
    return loginDetailsOf(vault, item, cipher)
  }

  async passwordHistory(...ref: Model.ItemRef): Promise<Model.PastPassword[]> {
    const { vault, item, cipher } = await this.localLogin(...ref)
    refuseReprompt(item)
    return decryptPasswordHistory(cipher, vault.keys)
  }

  async codeLogins(
    vaultId: string,
    page: URL,
    _frame?: Model.FrameRef,
    parentId?: number,
  ): Promise<Model.LoginSummary[]> {
    return (
      await this.logins(
        vaultId,
        page,
        parentId === undefined
          ? undefined
          : { trace: { id: parentId, result: {} } },
      )
    ).filter((login) => login.hasCode)
  }

  async oneTimeCode(
    ...[vaultId, loginId, page, _frame, trace]: ProviderArgs<"oneTimeCode">
  ): Promise<Model.OneTimeCode> {
    const { vault, item, cipher } = await this.pageItem(
      vaultId,
      loginId,
      page,
      trace?.id,
    )
    refuseReprompt(item)
    const key = item.hasTotp ? decryptTotp(cipher, vault.keys) : ""
    if (!key)
      throw new Model.VaultError("The login has no authenticator key", "noCode")
    try {
      return oneTimeCode(key)
    } catch {
      throw unreadableCodeKey()
    }
  }

  /** Every account takes an authenticator key into a login the user picks. */
  codeSetup(): Model.CodeSetup {
    return "login"
  }

  /** Stores an authenticator key in a login of the page, replacing the one it has. */
  async setUpCode(
    ...[vaultId, loginId, page, key, parentId]: ProviderArgs<"setUpCode">
  ): Promise<void> {
    if (!loginId)
      throw new Model.VaultError("No login was chosen", "invalidInput")
    requireCodeKey(key)
    const entry = await this.pageItem(vaultId, loginId, page, parentId)
    refuseReprompt(entry.item)
    await this.change(vaultId, entry, { totp: key }, parentId)
  }

  /** Only the extension's own views can read an item without a page match. */
  private localLogin(...[vaultId, loginId, parentId]: Model.ItemRef) {
    return this.pageItem(vaultId, loginId, null, parentId)
  }

  private async loginForEdit(...ref: Model.ItemRef) {
    const entry = await this.localLogin(...ref)
    refuseEdit(entry.item, entry.cipher)
    return entry
  }

  async editable(...ref: Model.ItemRef): Promise<Model.EditableLogin> {
    const { vault, item, cipher } = await this.loginForEdit(...ref)
    return editableLoginOf(vault.keys, item, cipher)
  }

  /** Save changed fields only so an unchanged password stays out of history. */
  async edit(...[vaultId, loginId, change, parentId]: ProviderArgs<"edit">) {
    const entry = await this.loginForEdit(vaultId, loginId, parentId)
    const { vault, item, cipher } = entry
    if (change.folderId !== undefined)
      requireFolder(vault.groups, change.folderId)
    const current = editableLoginOf(vault.keys, item, cipher)
    await this.change(vaultId, entry, loginChanges(current, change), parentId)
  }

  setFavorite(
    ...[vaultId, itemId, favorite, parentId]: ProviderArgs<"setFavorite">
  ): Promise<void> {
    return this.updatePersonalFields(vaultId, itemId, { favorite }, parentId)
  }

  private readonly collectionChanges = serialQueue()

  addToCollection(...args: ProviderArgs<"addToCollection">) {
    return this.changeCollection(true, ...args)
  }

  removeFromCollection(...args: ProviderArgs<"removeFromCollection">) {
    return this.changeCollection(false, ...args)
  }

  @traceStep("account.changeCollection", { parent: 4 })
  private changeCollection(
    add: boolean,
    ...[
      vaultId,
      itemId,
      collectionId,
      parentId,
    ]: ProviderArgs<"addToCollection">
  ): Promise<void> {
    return this.collectionChanges(async () => {
      const { vault, item, cipher } = await this.anyItem(
        vaultId,
        itemId,
        parentId,
      )
      const nextMemberships = prepareCollectionChange(
        vault.groups,
        item,
        cipher,
        {
          itemId,
          collectionId,
          add,
        },
      )
      await this.write(
        vaultId,
        async ({ api, accessToken, account }) => {
          const current = await api.cipherDetails(accessToken, itemId)
          const next = nextMemberships(current)
          if (!next) return savedItem(current, itemId)
          await this.sessions.unlockedSession(account.id)
          const updated = await api.updateCipherCollections(
            accessToken,
            itemId,
            next,
          )
          const saved = valueAt(updated, "CollectionIds")
          if (!isStringArray(saved) || saved.includes(collectionId) !== add)
            throw new Model.VaultError(
              "Collection assignment not confirmed",
              "notEditable",
            )
          return savedItem(updated, itemId)
        },
        parentId,
      )
    })
  }

  moveToFolder(
    ...[
      vaultId,
      itemId,
      fromFolderId,
      folderId,
      parentId,
    ]: ProviderArgs<"moveToFolder">
  ): Promise<void> {
    const change = { fromFolderId, folderId }
    return this.updatePersonalFields(vaultId, itemId, change, parentId)
  }

  private async updatePersonalFields(
    vaultId: string,
    itemId: string,
    change: PersonalChange,
    parentId?: number,
  ): Promise<void> {
    const { vault, cipher } = await this.anyItem(vaultId, itemId, parentId)
    const fields = personalFields(vault.groups, cipher, change)
    if (!fields) return
    await this.write(
      vaultId,
      async ({ api, accessToken }) =>
        savedItem(
          await api.updateCipherPartial(accessToken, itemId, fields),
          itemId,
        ),
      parentId,
    )
  }

  /** Validate the source list before writing. Only a permanent deletion uses HTTP DELETE. */
  private async changeItemState(
    action: ItemAction,
    ...[vaultId, itemId, parentId]: Model.ItemRef
  ) {
    if (action === "archive" || action === "trash") {
      const { item, cipher } = await this.anyItem(vaultId, itemId, parentId)
      refuseEdit(item, cipher)
    } else {
      const vault = await this.vaultOf(vaultId, parentId)
      const archived = action === "unarchive"
      const items = archived ? vault.archived : vault.trashed
      const item = items.find((candidate) => candidate.id === itemId)
      if (!item)
        throw new Model.VaultError(
          archived ? "Not in the archive" : "Not in the trash",
          "notFound",
        )
      if (!item.editable)
        throw new Model.VaultError("Read-only item", "notEditable")
    }

    await this.write(
      vaultId,
      async ({ api, accessToken }) => {
        if (action === "purge") {
          await api.deleteCipher(accessToken, itemId)
          return { kind: "purged", id: itemId }
        }
        if (action === "trash") {
          await api.trashCipher(accessToken, itemId)
          return { kind: "trashed", id: itemId }
        }
        return savedItem(
          await api.changeCipherState(accessToken, itemId, action),
          itemId,
        )
      },
      parentId,
    )
  }

  archive(...item: Model.ItemRef) {
    return this.changeItemState("archive", ...item)
  }

  unarchive(...item: Model.ItemRef) {
    return this.changeItemState("unarchive", ...item)
  }

  restore(...item: Model.ItemRef) {
    return this.changeItemState("restore", ...item)
  }

  purge(...item: Model.ItemRef) {
    return this.changeItemState("purge", ...item)
  }

  remove(...item: Model.ItemRef) {
    return this.changeItemState("trash", ...item)
  }

  async passkeys(
    vaultId: string,
    loginId: string,
  ): Promise<Passkeys.StoredPasskey[]> {
    const { vault, item, cipher } = await this.pageItem(vaultId, loginId, null)
    refuseReprompt(item)
    return decryptFido2Credentials(cipher, vault.keys)
  }

  async removePasskey(
    ...[vaultId, loginId, credentialId, parentId]: ProviderArgs<"removePasskey">
  ): Promise<void> {
    const entry = await this.loginForEdit(vaultId, loginId, parentId)
    const existing = decryptFido2Credentials(entry.cipher, entry.vault.keys)
    const remaining = existing.filter(
      (credential) => credential.credentialId !== credentialId,
    )
    if (remaining.length === existing.length)
      throw new Model.VaultError("Passkey not found", "notFound")
    await this.change(vaultId, entry, { fido2Credentials: remaining }, parentId)
  }

  /** Sends a change of an item; a change without fields sends nothing. */
  private async change(
    vaultId: string,
    { vault, cipher }: { vault: Vault; cipher: Record<string, unknown> },
    change: ItemChange,
    parentId?: number,
  ): Promise<void> {
    if (!Object.keys(change).length) return
    const id = String(valueAt(cipher, "Id"))
    await this.write(
      vaultId,
      async ({ api, accessToken, account }) => {
        const body = await itemUpdateRequest(
          cipher,
          change,
          vault.keys,
          account.userId,
        )
        return savedItem(await api.updateCipher(accessToken, id, body), id)
      },
      parentId,
    )
  }

  canSave(): boolean {
    return true
  }

  async findExisting(
    vaultId: string,
    page: URL,
    username: string,
    password: string,
    selection: Model.LoginSelection = {},
  ): Promise<Model.ExistingLogin | null> {
    const { vault, items } = await this.matching(vaultId, page)
    const candidates = items.filter((item) => item.username === username)
    if (!candidates.length && !selection.loginId) return null

    // An explicit choice must still belong to this page and account. Never
    // substitute the first namesake if that item was removed or changed.
    const eligible = selection.loginId
      ? candidates.filter((item) => item.id === selection.loginId)
      : candidates
    const ids = new Set(eligible.map((item) => item.id))
    const ciphers = new Map<string, Record<string, unknown>>()
    for (const cipher of vault.ciphers) {
      const id = valueAt(cipher, "Id")
      if (typeof id === "string" && ids.has(id)) ciphers.set(id, cipher)
      if (ciphers.size === ids.size) break
    }
    const matches = eligible.map((item) => {
      const cipher = ciphers.get(item.id)
      const saved = cipher && decryptPassword(cipher, vault.keys)
      return {
        item,
        cipher,
        samePassword: saved === undefined ? undefined : saved === password,
        current:
          !!selection.currentPassword && saved === selection.currentPassword,
        appended: !!saved && hasAppendedCode(page.hostname, password, saved),
      }
    })
    let possible = matches
    if (matches.length > 1) {
      if (selection.currentPassword)
        possible = matches.filter((match) => match.current)
      else if (matches.some((match) => match.samePassword))
        possible = matches.filter((match) => match.samePassword)
      else possible = matches.filter((match) => match.appended)
    }
    const [found, other] = possible
    if (!found || other)
      throw new Model.VaultError(
        "Cannot identify one saved login",
        "ambiguousLogin",
      )
    const selected = await withPass(vaultId, found.item)
    return {
      loginId: selected.id,
      samePassword: found.samePassword,
      ...(found.appended ? { appendedCode: true } : {}),
      editable: !!found.cipher && isEditable(selected, found.cipher),
    }
  }

  async folders(vaultId: string, parentId?: number): Promise<Model.Folder[]> {
    return (await this.groups(vaultId, parentId)).folders
  }

  async groups(vaultId: string, parentId?: number): Promise<Model.VaultGroups> {
    return (await this.vaultOf(vaultId, parentId)).groups
  }

  private async saveFolder(
    vaultId: string,
    name: string,
    parentId?: number,
    folderId?: string,
  ) {
    const trimmed = name.trim()
    if (!trimmed)
      throw new Model.VaultError("Folder name cannot be empty", "invalidInput")
    const { keys, groups } = await this.vaultOf(vaultId, parentId)
    if (folderId !== undefined) requireFolder(groups, folderId)
    const encrypted = keys.encrypt(trimmed, keys.userKey)
    if (!encrypted)
      throw new Model.VaultError("Folder name cannot be empty", "invalidInput")
    let id = folderId ?? ""
    await this.write(
      vaultId,
      async ({ api, accessToken }) => {
        if (folderId === undefined) {
          const response = await api.createFolder(accessToken, encrypted)
          id = String(valueAt(response, "Id") ?? "")
        } else await api.updateFolder(accessToken, folderId, encrypted)
        return null
      },
      parentId,
    )
    return { id, name: trimmed }
  }

  createFolder(vaultId: string, name: string, parentId?: number) {
    return this.saveFolder(vaultId, name, parentId)
  }

  async renameFolder(
    ...[vaultId, folderId, name, parentId]: ProviderArgs<"renameFolder">
  ) {
    await this.saveFolder(vaultId, name, parentId, folderId)
  }

  async deleteFolder(vaultId: string, folderId: string, parentId?: number) {
    requireFolder((await this.vaultOf(vaultId, parentId)).groups, folderId)
    await this.write(
      vaultId,
      async ({ api, accessToken }) => {
        await api.deleteFolder(accessToken, folderId)
        return null
      },
      parentId,
    )
  }

  async clone(...[vaultId, itemId, parentId]: Model.ItemRef) {
    const { vault, item, cipher } = await this.anyItem(
      vaultId,
      itemId,
      parentId,
    )
    refuseEdit(item, cipher)
    const originalName = vault.keys.decrypt(
      valueAt(cipher, "Name"),
      vault.keys.forCipher(cipher),
    )
    const owner = valueAt(cipher, "OrganizationId")
    const memberships = valueAt(cipher, "CollectionIds")
    const target =
      typeof owner === "string" && owner
        ? {
            organizationId: owner,
            collectionIds: isStringArray(memberships) ? memberships : [],
          }
        : undefined
    await this.createItem(
      vaultId,
      {
        target,
        request: (userId) =>
          cloneCipherRequest(
            cipher,
            vault.keys,
            userId,
            `${originalName} - Clone`,
          ),
      },
      parentId,
    )
  }

  async save(...[vaultId, login, attempt, parentId]: ProviderArgs<"save">) {
    const { keys, groups } = await this.vaultOf(vaultId, parentId)
    const details = login.details
    const name = details?.name.trim() || login.url?.hostname
    if (!name) throw new Model.VaultError("Missing login name", "invalidInput")
    const totp = details?.totp.trim() ?? ""
    if (totp) requireCodeKey(totp)
    const target = newItemTarget(groups, details)
    const fields = {
      ...details,
      ...target,
      name,
      totp,
      username: login.username,
      password: login.password,
      uri: login.url?.origin ?? "",
    }
    return this.saveNewItem(
      vaultId,
      attempt,
      {
        target,
        request: (userId) => newLoginRequest(fields, keys, userId),
        copies: (id) => this.storedCopies(vaultId, login, id),
      },
      parentId,
    )
  }

  /** New logins, notes, clones and passkeys use the same owner and cache update rules. */
  private createItem(
    vaultId: string,
    { request, target }: NewItem,
    parentId?: number,
  ) {
    return this.write(
      vaultId,
      async ({ api, accessToken, account }) => {
        const body = request(account.userId)
        const reply = target?.organizationId
          ? await api.createOrganizationCipher(accessToken, body, [
              ...target.collectionIds,
            ])
          : await api.createCipher(accessToken, body)
        return savedItem(reply)
      },
      parentId,
    )
  }

  /** Build the encrypted request only if a retry still needs to create the item. */
  @traceStep("account.saveNewItem", { parent: 3 })
  private saveNewItem(
    vaultId: string,
    attempt: string | undefined,
    item: NewItem & { copies: (parentId?: number) => Promise<string[]> },
    parentId?: number,
  ): Promise<void> {
    const create = () => this.createItem(vaultId, item, parentId)
    if (attempt === undefined) return create()

    const afterSync = async () => {
      await this.refresh(vaultId, parentId)
      return item.copies(parentId)
    }
    return createUnlessStored(
      vaultId,
      attempt,
      { current: () => item.copies(parentId), afterSync },
      create,
    )
  }

  /** Match retries by site, or by name among logins with no website. */
  private async storedCopies(
    vaultId: string,
    login: Model.NewLogin,
    parentId?: number,
  ): Promise<string[]> {
    const { vault, items: matches } = login.url
      ? await this.matching(vaultId, login.url, parentId)
      : { vault: await this.vaultOf(vaultId, parentId), items: null }
    const name = login.details?.name.trim()
    const items =
      matches ??
      vault.items.filter((item) => !item.uris.length && item.name === name)
    return items
      .filter(
        (item) =>
          item.username === login.username &&
          hasPassword(vault, item.id, login.password),
      )
      .map((item) => item.id)
  }

  /** Brings the account's stored items up to date with the server. */
  async refresh(vaultId: string, parentId?: number): Promise<void> {
    await this.cache.refreshIfChanged(accountIdOfVault(vaultId), parentId)
  }

  async update(
    ...[vaultId, loginId, login, parentId]: ProviderArgs<"update">
  ): Promise<Model.LoginUpdate> {
    const entry = await this.loginForEdit(vaultId, loginId, parentId)
    const { item } = entry
    const changes: ItemChange = { password: login.password }
    if (login.username && login.username !== item.username)
      changes.username = login.username
    const username = changes.username ?? item.username
    try {
      await this.change(vaultId, entry, changes, parentId)
    } catch (error) {
      // The server may have made the change and lost its reply on the way.
      if (!(error instanceof NetworkError)) throw error
      const changedAnyway = await this.changedOnServer(
        vaultId,
        loginId,
        username,
        login.password,
        parentId,
      ).catch(() => false)
      if (!changedAnyway) throw error
    }
    return { loginId, confirmed: true }
  }

  /** Whether the vault, synced again, has the login with this username and password. */
  @traceStep("account.changedOnServer", {
    parent: 4,
    result: (confirmed: boolean) => ({ confirmed }),
  })
  private async changedOnServer(
    vaultId: string,
    loginId: string,
    username: string,
    password: string,
    parentId?: number,
  ): Promise<boolean> {
    await this.refresh(vaultId, parentId)
    const synced = await this.vaultOf(vaultId, parentId)
    const item = synced.items.find((candidate) => candidate.id === loginId)
    return item?.username === username && hasPassword(synced, loginId, password)
  }

  /**
   * Audits all unlocked Bitwarden vaults locally for weak, reused, and HTTP-only login passwords.
   * Performs no network requests and skips reprompt-protected items.
   */
  async securityAudit(parentId?: number): Promise<SecurityAuditReport> {
    const allVaults = await this.vaults()
    const ready = await Promise.all(
      allVaults
        .filter((vault) => vault.status === "ready")
        .map(async (info) => ({
          info,
          vault: await this.vaultOf(info.id, parentId),
        })),
    )
    return runSecurityAudit(ready, summaryOf)
  }

  /** Whether at least one Bitwarden account is configured (unlocked or locked). */
  async hasConfiguredAccounts(): Promise<boolean> {
    return (await loadAccounts()).length > 0
  }

  /**
   * Lists Bitwarden passkeys matching `rpId` (and `allowCredentials` when it is not empty) across
   * the unlocked vaults of `within`, alongside any locked ones the user could unlock. `within`
   * holds vaults of this provider; callers pass the ones the page's site rules allow, so it has no
   * default.
   */
  async passkeysForRp(
    ...[rpId, allowCredentials, within, parentId]: ProviderArgs<"passkeysForRp">
  ): Promise<{
    passkeys: Passkeys.PasskeyOption[]
    lockedVaults: Model.VaultInfo[]
  }> {
    const allowSet =
      allowCredentials.length > 0
        ? new Set(allowCredentials.map((descriptor) => descriptor.id))
        : null
    const passkeys: Passkeys.PasskeyOption[] = []
    const { ready, lockedVaults } = passkeyVaults(within)
    for (const vaultInfo of ready) {
      const vault = await this.vaultOf(vaultInfo.id, parentId)
      passkeys.push(...collectVaultPasskeys(vaultInfo, vault, rpId, allowSet))
    }

    passkeys.sort((a, b) => b.creationDate.localeCompare(a.creationDate))
    return { passkeys, lockedVaults }
  }

  /**
   * Unlocked vaults of `within` (with matching editable logins) and locked ones for saving a new
   * passkey. `within` holds vaults of this provider; callers pass the ones the page's site rules
   * allow, so it has no default.
   */
  async passkeySaveTargets(
    ...[page, within, parentId]: ProviderArgs<"passkeySaveTargets">
  ): Promise<{
    saveTargets: Passkeys.PasskeySaveTarget[]
    lockedVaults: Model.VaultInfo[]
  }> {
    const saveTargets: Passkeys.PasskeySaveTarget[] = []
    const { ready, lockedVaults } = passkeyVaults(within)
    for (const vaultInfo of ready) {
      const { vault, items } = await this.matching(vaultInfo.id, page, parentId)
      saveTargets.push(passkeySaveTarget(vaultInfo, vault, items))
    }
    return { saveTargets, lockedVaults }
  }

  /**
   * Signs a WebAuthn assertion with the chosen Bitwarden passkey. `within` holds the vaults the
   * page's site rules allow, as for `passkeysForRp`; a vault outside it is refused.
   */
  async signPasskey(
    ...[
      vaultId,
      loginId,
      credentialId,
      request,
      within,
      parentId,
    ]: ProviderArgs<"signPasskey">
  ): Promise<Passkeys.SerializedGetResult> {
    requireWithin(vaultId, within)
    const check = this.unlockCheck(vaultId)
    const entry = await this.localLogin(vaultId, loginId, parentId)
    const { vault, item, cipher } = entry
    check()
    refuseReprompt(item)
    const storedCredentials = decryptFido2Credentials(cipher, vault.keys)
    const target = storedCredentials.find(
      (stored) =>
        stored.credentialId === credentialId ||
        credentialIdBase64Url(stored.credentialId) === credentialId,
    )
    if (!target) throw new Model.VaultError("Passkey not found", "notFound")
    const { credential, nextCounter } = await assertPasskeyCredential(
      target,
      request,
    )
    check()
    if (nextCounter > 0 && isEditable(item, cipher)) {
      const updated = storedCredentials.map((stored) =>
        stored === target
          ? { ...stored, counter: String(nextCounter) }
          : stored,
      )
      await this.change(
        vaultId,
        entry,
        { fido2Credentials: updated },
        parentId,
      ).catch(() => {})
    }
    check()
    return credential
  }

  /**
   * Creates a new ECDSA P-256 passkey and saves it to a new or existing Bitwarden login.
   * `within` holds the vaults the page's site rules allow; a vault outside it is refused.
   */
  async createPasskey(
    ...[
      vaultId,
      loginId,
      request,
      within,
      parentId,
    ]: ProviderArgs<"createPasskey">
  ): Promise<Passkeys.SerializedCreateResult> {
    requireWithin(vaultId, within)
    const check = this.unlockCheck(vaultId)
    const vault = await this.vaultOf(vaultId, parentId)
    check()
    if (hasExcludedPasskey(vault, request.rpId, request.excludeCredentials)) {
      throw new Model.VaultError(
        "A passkey for this account already exists in this vault",
        "invalidInput",
      )
    }

    const { stored, credential } = await createPasskeyCredential(request)
    check()

    if (loginId) {
      const { item, cipher } = await this.localLogin(vaultId, loginId, parentId)
      check()
      refuseEdit(item, cipher)
      const existing = decryptFido2Credentials(cipher, vault.keys)
      await this.change(
        vaultId,
        { vault, cipher },
        { fido2Credentials: [...existing, stored] },
        parentId,
      )
    } else {
      const fields = {
        name: request.rpName || request.rpId,
        username: request.userName || request.userDisplayName,
        password: "",
        uri: request.origin,
        fido2Credentials: [stored],
      }
      await this.createItem(
        vaultId,
        {
          request: (userId) => newLoginRequest(fields, vault.keys, userId),
        },
        parentId,
      )
    }

    check()
    return credential
  }
}
