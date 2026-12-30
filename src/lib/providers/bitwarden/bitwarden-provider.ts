import { hasAppendedCode } from "@/lib/appended-code"
import { isStringArray } from "@/lib/guards"
import { uriMatches } from "@/lib/matching"
import type {
  PasskeyCreateRequest,
  PasskeyDescriptor,
  PasskeyGetRequest,
  PasskeyOption,
  PasskeySaveTarget,
  SerializedCreateResult,
  SerializedGetResult,
  StoredPasskey,
} from "@/lib/passkeys/types"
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
import { RECORD_FIELDS, type VaultRecord } from "@/lib/vault-record"
import type { SecurityAuditReport } from "../audit"
import type {
  IdleLock,
  PasskeyUnlockRequest,
  VaultPasskeys,
  VaultUnlock,
} from "../types"
import {
  type CodeSetup,
  type Credential,
  type EditableLogin,
  type EditableNote,
  type ExistingLogin,
  type Folder,
  type FrameRef,
  type ItemGrouping,
  type ListOptions,
  type LoginDetails,
  type LoginEdit,
  type LoginSelection,
  type LoginSummary,
  type LoginUpdate,
  type NewLogin,
  type NoteDetails,
  type OneTimeCode,
  type PastPassword,
  type SearchResults,
  type TrashedItem,
  type VaultContents,
  VaultError,
  type VaultGroups,
  type VaultInfo,
  type VaultProvider,
  type VaultTraits,
} from "../types"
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
  createOwnedCipher,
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
  searchSummaryOf,
  summaryOf,
  unreadableCodeKey,
} from "./item-helpers"
import { findLogin, findNote, isNoteId } from "./item-lookup"
import {
  type PersonalChange,
  personalFields,
  prepareCollectionChange,
} from "./item-organization"
import { type ItemOutcome, savedItem } from "./item-outcomes"
import { itemSearch } from "./item-search"
import type { VaultKeys } from "./keys"
import {
  collectVaultPasskeys,
  hasExcludedPasskey,
  passkeySaveTarget,
  passkeyVaults,
} from "./passkeys"
import { grantPass, type RepromptItem, withPass } from "./reprompt-passes"
import {
  cloneCipherRequest,
  type ItemChange,
  itemUpdateRequest,
  newLoginRequest,
  newNoteRequest,
} from "./requests"
import { createUnlessStored } from "./save-attempts"
import { type CustomEndpoints, webVaultUrl } from "./server"
import {
  type PasskeyChallenge,
  type PendingSignInView,
  type SecurityKeyChallenge,
  SignInFlow,
  type SignInOutcome,
} from "./sign-in"
import { type UriMatcherFactory, type Vault, VaultCache } from "./vault-cache"
import { accountIdOfVault, isBitwardenVault, vaultIdOf } from "./vault-id"

export type {
  PasskeyChallenge,
  PendingSignInView,
  SecurityKeyChallenge,
  SignInOutcome,
}

const ruleNames = {
  [MatchType.Domain]: "domain",
  [MatchType.Host]: "host",
  [MatchType.StartsWith]: "prefix",
  [MatchType.Exact]: "exact",
  [MatchType.RegularExpression]: "regex",
  [MatchType.Never]: "never",
} as const

const matchCounters = {
  [MatchType.Domain]: "domainMatches",
  [MatchType.Host]: "hostMatches",
  [MatchType.StartsWith]: "prefixMatches",
  [MatchType.Exact]: "exactMatches",
  [MatchType.RegularExpression]: "regexMatches",
  [MatchType.Never]: undefined,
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

/** Refuses a vault that is not one of `within`, the vaults the page's site rules allow. */
function requireWithin(vaultId: string, within: readonly VaultInfo[]): void {
  if (!within.some((vault) => vault.id === vaultId))
    throw new VaultError("The vault does not serve this site", "unknownVault")
}

/** Whether the vault's item with this ID has this password. */
function hasPassword(vault: Vault, itemId: string, password: string): boolean {
  const cipher = vault.ciphers.find((saved) => valueAt(saved, "Id") === itemId)
  return (
    cipher !== undefined && decryptPassword(cipher, vault.keys) === password
  )
}

function sameRecord(a?: VaultRecord, b?: VaultRecord) {
  return (
    a?.kind === b?.kind &&
    (!a ||
      RECORD_FIELDS[a.kind].every(
        (field) => (a.values[field] ?? "") === (b?.values[field] ?? ""),
      ))
  )
}
function matchesNote(
  vault: Vault,
  noteId: string,
  note: EditableNote,
): boolean {
  const cipher = vault.noteCiphers.find(
    (saved) => valueAt(saved, "Id") === noteId,
  )
  return (
    cipher !== undefined &&
    decryptDetails(cipher, vault.keys).notes === note.text &&
    sameRecord(decryptRecord(cipher, vault.keys), note.record)
  )
}

/** An account keeps every field of a login, its passkeys too, and any number of logins per site. */
export const BITWARDEN_TRAITS: VaultTraits = {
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
export class BitwardenProvider implements VaultProvider {
  readonly kind = "bitwarden" as const
  readonly traits = BITWARDEN_TRAITS

  get webAuthn(): VaultPasskeys {
    return this
  }

  get idleLock(): IdleLock {
    return this
  }

  private readonly listeners = new Set<(lockedVaultId?: string) => void>()
  private readonly sessions: AccountSessions
  private readonly cache: VaultCache
  private readonly signInFlow: SignInFlow

  constructor(loadCrypto: () => Promise<VaultCrypto>) {
    this.sessions = new AccountSessions(loadCrypto, (accountId) =>
      this.cache.forget(accountId),
    )
    this.cache = new VaultCache(this.sessions, loadCrypto, () => this.changed())
    this.signInFlow = new SignInFlow(loadCrypto, (...args) =>
      this.finishSignIn(...args),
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

  async vaults(): Promise<VaultInfo[]> {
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

  signIn(
    server: string,
    credentials: { email: string; password: string },
    endpoints?: CustomEndpoints,
    parentId?: number,
  ): Promise<SignInOutcome> {
    return this.signInFlow.signIn(server, credentials, endpoints, parentId)
  }

  /** See {@link SignInFlow.overtakenCheck}. */
  signInOvertakenCheck(): () => void {
    return this.signInFlow.overtakenCheck()
  }

  passkeyChallenge(
    ...request: Parameters<SignInFlow["passkeyChallenge"]>
  ): Promise<PasskeyChallenge> {
    return this.signInFlow.passkeyChallenge(...request)
  }

  signInWithPasskey(
    ...attempt: Parameters<SignInFlow["signInWithPasskey"]>
  ): Promise<string> {
    return this.signInFlow.signInWithPasskey(...attempt)
  }

  securityKeyChallenge(parentId?: number): Promise<SecurityKeyChallenge> {
    return this.signInFlow.securityKeyChallenge(parentId)
  }

  pendingSignIn(): Promise<PendingSignInView | null> {
    return this.signInFlow.pendingSignIn()
  }

  cancelSignIn(): Promise<void> {
    return this.signInFlow.cancelSignIn()
  }

  sendEmailCode(parentId?: number): Promise<void> {
    return this.signInFlow.sendEmailCode(parentId)
  }

  submitSecondStep(
    ...step: Parameters<SignInFlow["submitSecondStep"]>
  ): Promise<string> {
    return this.signInFlow.submitSecondStep(...step)
  }

  private async finishSignIn(
    ...[server, endpoints, account, parentId]: Parameters<
      AccountSessions["establish"]
    >
  ): Promise<string> {
    const accountId = await this.sessions.establish(
      server,
      endpoints,
      account,
      parentId,
    )
    this.changed()
    await this.cache.sync(accountId, undefined, parentId).catch(() => {})
    return accountId
  }

  unlockCheck(vaultId: string): () => void {
    return this.sessions.accessCheck(accountIdOfVault(vaultId))
  }

  unlockVault(
    vaultId: string,
    unlock: VaultUnlock,
    parentId?: number,
  ): Promise<void> {
    const accountId = accountIdOfVault(vaultId)
    if ("masterPassword" in unlock)
      return this.unlock(accountId, unlock.masterPassword, parentId)
    const { credentialId, prfOutput } = unlock.passkey
    return this.unlockWithPasskey(accountId, credentialId, prfOutput, parentId)
  }

  vaultUnlockRequest(vaultId: string): Promise<PasskeyUnlockRequest | null> {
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
  async passkeyUnlock(accountId: string): Promise<PasskeyUnlockRequest | null> {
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
    vaultId: string,
    itemId: string,
    password: string,
    parentId?: number,
  ): Promise<void> {
    const accountId = accountIdOfVault(vaultId)
    const { items, notes, trashed, archived } = await this.vaultOf(
      vaultId,
      parentId,
    )
    if (
      ![...items, ...notes, ...trashed, ...archived].some(
        (item) => item.id === itemId,
      )
    )
      throw new VaultError("Unknown item", "notFound")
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
    trace?: ListOptions["trace"],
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
    vaultId: string,
    page: URL,
    options?: ListOptions,
  ): Promise<LoginSummary[]> {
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
        const key = matchCounters[address.match]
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
        const key = matchCounters[rule]
        trace.detail.log("match.rule", {
          matchRule: ruleNames[rule],
          checks: count,
          matches: key ? (trace.result[key] ?? 0) : 0,
        })
      }
    }
    return logins
  }

  async search(
    vaultId: string,
    query: string,
    trace?: ListOptions["trace"],
  ): Promise<SearchResults> {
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
  async allItems(vaultId: string, parentId?: number): Promise<VaultContents> {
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
  private async anyItem(
    vaultId: string,
    itemId: string,
    parentId?: number,
  ): Promise<{
    vault: Vault
    item: RepromptItem
    cipher: Record<string, unknown>
  }> {
    const vault = await this.vaultOf(vaultId, parentId)
    const { item, cipher } = isNoteId(vault, itemId)
      ? findNote(vault, itemId)
      : findLogin(vault, itemId)
    return { vault, item: await withPass(vaultId, item), cipher }
  }

  async note(
    vaultId: string,
    noteId: string,
    parentId?: number,
  ): Promise<NoteDetails> {
    const { vault, note, cipher } = await this.noteEntry(
      vaultId,
      noteId,
      parentId,
    )
    return noteDetailsOf(vault, note, cipher)
  }

  async editableNote(
    vaultId: string,
    noteId: string,
    parentId?: number,
  ): Promise<EditableNote> {
    const { vault, note, cipher } = await this.noteEntry(
      vaultId,
      noteId,
      parentId,
    )
    refuseEdit(note, cipher)
    return editableNoteOf(vault.keys, note, cipher)
  }

  async saveNote(
    vaultId: string,
    note: EditableNote,
    attempt?: string,
    parentId?: number,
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
    note: EditableNote,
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
    vaultId: string,
    noteId: string,
    next: EditableNote,
    parentId?: number,
  ): Promise<void> {
    const { vault, note, cipher } = await this.noteEntry(
      vaultId,
      noteId,
      parentId,
    )
    refuseEdit(note, cipher)
    const current = editableNoteOf(vault.keys, note, cipher)
    const changed = noteChanges(current, next, vault.groups)
    await this.change(vaultId, vault.keys, cipher, changed, parentId)
  }

  /**
   * A login with its encrypted item. With a page, only an active login of that page is found;
   * without one, any login of the vault (trashed ones included), for Keyward's own views.
   */
  @traceStep("account.pageItem", { parent: 3 })
  private async pageItem(
    vaultId: string,
    loginId: string,
    page: URL | null,
    parentId?: number,
  ): Promise<{
    vault: Vault
    item: LoginItem
    cipher: Record<string, unknown>
  }> {
    if (page) {
      const { vault, items } = await this.matching(vaultId, page, parentId)
      const item = items.find((candidate) => candidate.id === loginId)
      const cipher = vault.ciphers.find(
        (candidate) => valueAt(candidate, "Id") === loginId,
      )
      if (!item || !cipher)
        throw new VaultError("The login does not match this page", "notFound")
      return { vault, item: await withPass(vaultId, item), cipher }
    }
    const vault = await this.vaultOf(vaultId, parentId)
    const { item, cipher } = findLogin(vault, loginId)
    return { vault, item: await withPass(vaultId, item), cipher }
  }

  async credential(
    vaultId: string,
    loginId: string,
    page: URL | null,
    trace?: ListOptions["trace"],
  ): Promise<Credential> {
    const { vault, item, cipher } = await this.pageItem(
      vaultId,
      loginId,
      page,
      trace?.id,
    )
    return credentialOf(vault, item, cipher, page)
  }

  async details(
    vaultId: string,
    loginId: string,
    page: URL | null,
    parentId?: number,
  ): Promise<LoginDetails> {
    const { vault, item, cipher } = await this.pageItem(
      vaultId,
      loginId,
      page,
      parentId,
    )
    return loginDetailsOf(vault, item, cipher)
  }

  async passwordHistory(
    vaultId: string,
    loginId: string,
    parentId?: number,
  ): Promise<PastPassword[]> {
    const { vault, item, cipher } = await this.pageItem(
      vaultId,
      loginId,
      null,
      parentId,
    )
    refuseReprompt(item)
    return decryptPasswordHistory(cipher, vault.keys)
  }

  async codeLogins(
    vaultId: string,
    page: URL,
    _frame?: FrameRef,
    parentId?: number,
  ): Promise<LoginSummary[]> {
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
    vaultId: string,
    loginId: string,
    page: URL | null,
    _frame?: FrameRef,
    trace?: ListOptions["trace"],
  ): Promise<OneTimeCode> {
    const { vault, item, cipher } = await this.pageItem(
      vaultId,
      loginId,
      page,
      trace?.id,
    )
    refuseReprompt(item)
    const key = item.hasTotp ? decryptTotp(cipher, vault.keys) : ""
    if (!key)
      throw new VaultError("The login has no authenticator key", "noCode")
    try {
      return oneTimeCode(key)
    } catch {
      throw unreadableCodeKey()
    }
  }

  /** Every account takes an authenticator key into a login the user picks. */
  codeSetup(): CodeSetup {
    return "login"
  }

  /** Stores an authenticator key in a login of the page, replacing the one it has. */
  async setUpCode(
    vaultId: string,
    loginId: string | null,
    page: URL,
    key: string,
    parentId?: number,
  ): Promise<void> {
    if (!loginId) throw new VaultError("No login was chosen", "invalidInput")
    requireCodeKey(key)
    const { vault, item, cipher } = await this.pageItem(
      vaultId,
      loginId,
      page,
      parentId,
    )
    refuseReprompt(item)
    await this.change(vaultId, vault.keys, cipher, { totp: key }, parentId)
  }

  async editable(
    vaultId: string,
    loginId: string,
    parentId?: number,
  ): Promise<EditableLogin> {
    const { vault, item, cipher } = await this.pageItem(
      vaultId,
      loginId,
      null,
      parentId,
    )
    refuseEdit(item, cipher)
    return editableLoginOf(vault.keys, item, cipher)
  }

  /** Saves the fields that differ from the item's; an unchanged password stays out of the history. */
  async edit(
    vaultId: string,
    loginId: string,
    change: LoginEdit,
    parentId?: number,
  ): Promise<void> {
    const { vault, item, cipher } = await this.pageItem(
      vaultId,
      loginId,
      null,
      parentId,
    )
    refuseEdit(item, cipher)
    if (change.folderId !== undefined)
      requireFolder(vault.groups, change.folderId)
    const changed = loginChanges(
      editableLoginOf(vault.keys, item, cipher),
      change,
    )
    await this.change(vaultId, vault.keys, cipher, changed, parentId)
  }

  setFavorite(
    vaultId: string,
    itemId: string,
    favorite: boolean,
    parentId?: number,
  ): Promise<void> {
    return this.updatePersonalFields(vaultId, itemId, { favorite }, parentId)
  }

  private readonly collectionChanges = serialQueue()

  addToCollection(
    vaultId: string,
    itemId: string,
    collectionId: string,
    parentId?: number,
  ): Promise<void> {
    return this.changeCollection(vaultId, itemId, collectionId, true, parentId)
  }

  removeFromCollection(
    vaultId: string,
    itemId: string,
    collectionId: string,
    parentId?: number,
  ): Promise<void> {
    return this.changeCollection(vaultId, itemId, collectionId, false, parentId)
  }

  @traceStep("account.changeCollection", { parent: 4 })
  private changeCollection(
    vaultId: string,
    itemId: string,
    collectionId: string,
    add: boolean,
    parentId?: number,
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
            throw new VaultError(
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
    vaultId: string,
    itemId: string,
    fromFolderId: string | null,
    folderId: string | null,
    parentId?: number,
  ): Promise<void> {
    return this.updatePersonalFields(
      vaultId,
      itemId,
      {
        fromFolderId,
        folderId,
      },
      parentId,
    )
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

  /** Applies a server operation that returns the changed cipher and keeps the local cache current. */
  private async saveCipherOutcome(
    vaultId: string,
    itemId: string,
    send: (
      api: BitwardenApi,
      accessToken: string,
    ) => Promise<Record<string, unknown>>,
    parentId?: number,
  ): Promise<void> {
    await this.write(
      vaultId,
      async ({ api, accessToken }) =>
        savedItem(await send(api, accessToken), itemId),
      parentId,
    )
  }

  /** A trashed item Keyward may restore or delete. */
  private async trashedItem(
    vaultId: string,
    itemId: string,
    parentId?: number,
  ): Promise<TrashedItem> {
    const { trashed } = await this.vaultOf(vaultId, parentId)
    const item = trashed.find((candidate) => candidate.id === itemId)
    if (!item) throw new VaultError("Not in the trash", "notFound")
    if (!item.editable) throw new VaultError("Read-only item", "notEditable")
    return item
  }

  async restore(
    vaultId: string,
    itemId: string,
    parentId?: number,
  ): Promise<void> {
    await this.trashedItem(vaultId, itemId, parentId)
    await this.saveCipherOutcome(
      vaultId,
      itemId,
      (api, accessToken) => api.restoreCipher(accessToken, itemId),
      parentId,
    )
  }

  async purge(
    vaultId: string,
    itemId: string,
    parentId?: number,
  ): Promise<void> {
    await this.trashedItem(vaultId, itemId, parentId)
    await this.write(
      vaultId,
      async ({ api, accessToken }) => {
        await api.deleteCipher(accessToken, itemId)
        return { kind: "purged", id: itemId }
      },
      parentId,
    )
  }

  async remove(
    vaultId: string,
    itemId: string,
    parentId?: number,
  ): Promise<void> {
    const { item, cipher } = await this.anyItem(vaultId, itemId, parentId)
    refuseEdit(item, cipher)
    await this.write(
      vaultId,
      async ({ api, accessToken }) => {
        await api.trashCipher(accessToken, itemId)
        return { kind: "trashed", id: itemId }
      },
      parentId,
    )
  }

  async passkeys(vaultId: string, loginId: string): Promise<StoredPasskey[]> {
    const { vault, item, cipher } = await this.pageItem(vaultId, loginId, null)
    refuseReprompt(item)
    return decryptFido2Credentials(cipher, vault.keys)
  }

  async removePasskey(
    vaultId: string,
    loginId: string,
    credentialId: string,
    parentId?: number,
  ): Promise<void> {
    const { vault, item, cipher } = await this.pageItem(
      vaultId,
      loginId,
      null,
      parentId,
    )
    refuseEdit(item, cipher)
    const existing = decryptFido2Credentials(cipher, vault.keys)
    const remaining = existing.filter(
      (credential) => credential.credentialId !== credentialId,
    )
    if (remaining.length === existing.length)
      throw new VaultError("Passkey not found", "notFound")
    await this.change(
      vaultId,
      vault.keys,
      cipher,
      {
        fido2Credentials: remaining,
      },
      parentId,
    )
  }

  /** Sends a change of an item; a change without fields sends nothing. */
  private async change(
    vaultId: string,
    keys: VaultKeys,
    cipher: Record<string, unknown>,
    change: ItemChange,
    parentId?: number,
  ): Promise<void> {
    if (!Object.keys(change).length) return
    const id = String(valueAt(cipher, "Id"))
    await this.write(
      vaultId,
      async ({ api, accessToken, account }) =>
        savedItem(
          await api.updateCipher(
            accessToken,
            id,
            await itemUpdateRequest(cipher, change, keys, account.userId),
          ),
          id,
        ),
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
    selection: LoginSelection = {},
  ): Promise<ExistingLogin | null> {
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
      throw new VaultError("Cannot identify one saved login", "ambiguousLogin")
    const selected = await withPass(vaultId, found.item)
    return {
      loginId: selected.id,
      samePassword: found.samePassword,
      ...(found.appended ? { appendedCode: true } : {}),
      editable: !!found.cipher && isEditable(selected, found.cipher),
    }
  }

  async folders(vaultId: string, parentId?: number): Promise<Folder[]> {
    const { groups } = await this.vaultOf(vaultId, parentId)
    return groups.folders
  }

  async groups(vaultId: string, parentId?: number): Promise<VaultGroups> {
    const { groups } = await this.vaultOf(vaultId, parentId)
    return groups
  }

  private async folderName(
    vaultId: string,
    name: string,
    folderId?: string,
    parentId?: number,
  ) {
    const trimmed = name.trim()
    if (!trimmed)
      throw new VaultError("Folder name cannot be empty", "invalidInput")
    const { keys, groups } = await this.vaultOf(vaultId, parentId)
    if (folderId !== undefined) requireFolder(groups, folderId)
    const encrypted = keys.encrypt(trimmed, keys.userKey)
    if (!encrypted)
      throw new VaultError("Folder name cannot be empty", "invalidInput")
    return { trimmed, encrypted }
  }

  async createFolder(
    vaultId: string,
    name: string,
    parentId?: number,
  ): Promise<Folder> {
    const { trimmed, encrypted } = await this.folderName(
      vaultId,
      name,
      undefined,
      parentId,
    )
    let createdId = ""
    await this.write(
      vaultId,
      async ({ api, accessToken }) => {
        const response = await api.createFolder(accessToken, encrypted)
        createdId = String(valueAt(response, "Id") ?? "")
        return null
      },
      parentId,
    )
    return { id: createdId, name: trimmed }
  }

  async renameFolder(
    vaultId: string,
    folderId: string,
    name: string,
    parentId?: number,
  ): Promise<void> {
    const { encrypted } = await this.folderName(
      vaultId,
      name,
      folderId,
      parentId,
    )
    await this.write(
      vaultId,
      async ({ api, accessToken }) => {
        await api.updateFolder(accessToken, folderId, encrypted)
        return null
      },
      parentId,
    )
  }

  async deleteFolder(
    vaultId: string,
    folderId: string,
    parentId?: number,
  ): Promise<void> {
    const { groups } = await this.vaultOf(vaultId, parentId)
    requireFolder(groups, folderId)
    await this.write(
      vaultId,
      async ({ api, accessToken }) => {
        await api.deleteFolder(accessToken, folderId)
        return null
      },
      parentId,
    )
  }

  async clone(
    vaultId: string,
    itemId: string,
    parentId?: number,
  ): Promise<void> {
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
    const cloneName = `${originalName} - Clone`
    const organizationId = valueAt(cipher, "OrganizationId")
    const ownerOrgId =
      typeof organizationId === "string" && organizationId
        ? organizationId
        : null
    const listedCollectionIds = valueAt(cipher, "CollectionIds")
    const collectionIds =
      ownerOrgId && isStringArray(listedCollectionIds)
        ? listedCollectionIds
        : []
    await this.write(
      vaultId,
      async ({ api, accessToken, account }) =>
        savedItem(
          await createOwnedCipher(
            api,
            accessToken,
            cloneCipherRequest(cipher, vault.keys, account.userId, cloneName),
            ownerOrgId,
            collectionIds,
          ),
        ),
      parentId,
    )
  }

  async archive(
    vaultId: string,
    itemId: string,
    parentId?: number,
  ): Promise<void> {
    const { item, cipher } = await this.anyItem(vaultId, itemId, parentId)
    refuseEdit(item, cipher)
    await this.saveCipherOutcome(
      vaultId,
      itemId,
      (api, accessToken) => api.archiveCipher(accessToken, itemId),
      parentId,
    )
  }

  async unarchive(
    vaultId: string,
    itemId: string,
    parentId?: number,
  ): Promise<void> {
    const { archived } = await this.vaultOf(vaultId, parentId)
    const item = archived.find((candidate) => candidate.id === itemId)
    if (!item) throw new VaultError("Not in the archive", "notFound")
    if (!item.editable) throw new VaultError("Read-only item", "notEditable")
    await this.saveCipherOutcome(
      vaultId,
      itemId,
      (api, accessToken) => api.unarchiveCipher(accessToken, itemId),
      parentId,
    )
  }

  async save(
    vaultId: string,
    login: NewLogin,
    attempt?: string,
    parentId?: number,
  ): Promise<void> {
    const { keys, groups } = await this.vaultOf(vaultId, parentId)
    const details = login.details
    const name = details?.name.trim() || login.url?.hostname
    if (!name) throw new VaultError("Missing login name", "invalidInput")
    const totp = details?.totp.trim() ?? ""
    if (totp) requireCodeKey(totp)
    const target = newItemTarget(groups, details)
    return this.saveNewItem(
      vaultId,
      attempt,
      {
        target,
        request: (userId) =>
          newLoginRequest(
            {
              name,
              username: login.username,
              password: login.password,
              uri: login.url?.origin ?? "",
              uris: details?.uris,
              notes: details?.notes,
              totp,
              customFields: details?.customFields,
              reprompt: details?.reprompt,
              fido2Credentials: details?.fido2Credentials,
              ...target,
            },
            keys,
            userId,
          ),
        copies: (id) => this.storedCopies(vaultId, login, id),
      },
      parentId,
    )
  }

  /** Build the encrypted request only if a retry still needs to create the item. */
  @traceStep("account.saveNewItem", { parent: 3 })
  private saveNewItem(
    vaultId: string,
    attempt: string | undefined,
    item: {
      target: ItemGrouping
      request: (userId: string) => Record<string, unknown>
      copies: (parentId?: number) => Promise<string[]>
    },
    parentId?: number,
  ): Promise<void> {
    const { organizationId, collectionIds } = item.target
    const create = () =>
      this.write(
        vaultId,
        async ({ api, accessToken, account }) => {
          const body = item.request(account.userId)
          const reply = await createOwnedCipher(
            api,
            accessToken,
            body,
            organizationId,
            collectionIds,
          )
          return savedItem(reply)
        },
        parentId,
      )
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
    login: NewLogin,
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
    vaultId: string,
    loginId: string,
    login: NewLogin,
    parentId?: number,
  ): Promise<LoginUpdate> {
    const { vault, item, cipher } = await this.pageItem(
      vaultId,
      loginId,
      null,
      parentId,
    )
    refuseEdit(item, cipher)
    const changes: ItemChange = { password: login.password }
    if (login.username && login.username !== item.username)
      changes.username = login.username
    const username = changes.username ?? item.username
    try {
      await this.change(vaultId, vault.keys, cipher, changes, parentId)
    } catch (error) {
      // The server may have made the change and lost its reply on the way.
      const outcomeUnknown = error instanceof NetworkError
      const changedAnyway =
        outcomeUnknown &&
        (await this.changedOnServer(
          vaultId,
          loginId,
          username,
          login.password,
          parentId,
        ).catch(() => false))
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
    rpId: string,
    allowCredentials: readonly PasskeyDescriptor[],
    within: readonly VaultInfo[],
    parentId?: number,
  ): Promise<{ passkeys: PasskeyOption[]; lockedVaults: VaultInfo[] }> {
    const allowSet =
      allowCredentials.length > 0
        ? new Set(allowCredentials.map((descriptor) => descriptor.id))
        : null
    const passkeys: PasskeyOption[] = []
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
    page: URL,
    within: readonly VaultInfo[],
    parentId?: number,
  ): Promise<{
    saveTargets: PasskeySaveTarget[]
    lockedVaults: VaultInfo[]
  }> {
    const saveTargets: PasskeySaveTarget[] = []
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
    vaultId: string,
    loginId: string,
    credentialId: string,
    request: PasskeyGetRequest,
    within: readonly VaultInfo[],
    parentId?: number,
  ): Promise<SerializedGetResult> {
    requireWithin(vaultId, within)
    const check = this.unlockCheck(vaultId)
    const { vault, item, cipher } = await this.pageItem(
      vaultId,
      loginId,
      null,
      parentId,
    )
    check()
    refuseReprompt(item)
    const storedCredentials = decryptFido2Credentials(cipher, vault.keys)
    const target = storedCredentials.find(
      (stored) =>
        stored.credentialId === credentialId ||
        credentialIdBase64Url(stored.credentialId) === credentialId,
    )
    if (!target) throw new VaultError("Passkey not found", "notFound")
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
        vault.keys,
        cipher,
        {
          fido2Credentials: updated,
        },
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
    vaultId: string,
    loginId: string | null,
    request: PasskeyCreateRequest,
    within: readonly VaultInfo[],
    parentId?: number,
  ): Promise<SerializedCreateResult> {
    requireWithin(vaultId, within)
    const check = this.unlockCheck(vaultId)
    const vault = await this.vaultOf(vaultId, parentId)
    check()
    if (hasExcludedPasskey(vault, request.rpId, request.excludeCredentials)) {
      throw new VaultError(
        "A passkey for this account already exists in this vault",
        "invalidInput",
      )
    }

    const { stored, credential } = await createPasskeyCredential(request)
    check()

    if (loginId) {
      const { item, cipher } = await this.pageItem(
        vaultId,
        loginId,
        null,
        parentId,
      )
      check()
      refuseEdit(item, cipher)
      const existing = decryptFido2Credentials(cipher, vault.keys)
      await this.change(
        vaultId,
        vault.keys,
        cipher,
        {
          fido2Credentials: [...existing, stored],
        },
        parentId,
      )
    } else {
      await this.write(
        vaultId,
        async ({ api, accessToken, account }) =>
          savedItem(
            await api.createCipher(
              accessToken,
              newLoginRequest(
                {
                  name: request.rpName || request.rpId,
                  username: request.userName || request.userDisplayName,
                  password: "",
                  uri: request.origin,
                  fido2Credentials: [stored],
                },
                vault.keys,
                account.userId,
              ),
            ),
          ),
        parentId,
      )
    }

    check()
    return credential
  }
}
