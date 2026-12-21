import { hasAppendedCode } from "@/lib/appended-code"
import { isStringArray } from "@/lib/guards"
import { uriMatches } from "@/lib/matching"
import type {
  PasskeyCreateRequest,
  PasskeyDescriptor,
  PasskeyGetRequest,
  PasskeyOption,
  SerializedCreateResult,
  SerializedGetResult,
  StoredPasskey,
} from "@/lib/passkeys/types"
import {
  assertPasskeyCredential,
  createPasskeyCredential,
  credentialIdBase64Url,
} from "@/lib/passkeys/webauthn"
import { textMatchesQuery } from "@/lib/search-text"
import { serialQueue } from "@/lib/serial-queue"
import { getSettings, MatchType, siteSettingsFor } from "@/lib/settings"
import { hostOfSavedUri, siteDomainOf } from "@/lib/site"
import { oneTimeCode } from "@/lib/totp"
import {
  type CodeSetup,
  type Credential,
  type EditableLogin,
  type EditableNote,
  type ExistingLogin,
  type Folder,
  type ListOptions,
  type LoginDetails,
  type LoginEdit,
  type LoginSummary,
  type NewLogin,
  type NoteDetails,
  type NoteSummary,
  type OneTimeCode,
  type PastPassword,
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
  loadSecret,
  loadSession,
  loadSyncedAt,
  type StoredAccount,
  saveSecret,
  updateAccount,
} from "./account-store"
import { type BitwardenApi, NetworkError, valueAt } from "./api"
import {
  type CrossVaultConflict,
  type CrossVaultConflictEntry,
  ciphersById,
  runSecurityAudit,
  type SecurityAuditFinding,
  type SecurityAuditReport,
} from "./audit"

export type {
  CrossVaultConflict,
  CrossVaultConflictEntry,
  SecurityAuditFinding,
  SecurityAuditReport,
}

import { CIPHER_TYPE_LOGIN, CIPHER_TYPE_SECURE_NOTE } from "./cipher-types"
import type { VaultCrypto } from "./crypto"
import {
  decryptDetails,
  decryptFido2Credentials,
  decryptLogin,
  decryptNote,
  decryptPassword,
  decryptPasswordHistory,
  decryptTotp,
  type LoginItem,
  matchesQuery,
  type NoteItem,
} from "./decrypt"
import {
  accountLabelLines,
  checkedCollections,
  createOwnedCipher,
  editableLoginOf,
  editableNoteOf,
  fillFields,
  isEditable,
  itemLocation,
  loginChanges,
  noteSummaryOf,
  refuseEdit,
  refuseReprompt,
  requireCodeKey,
  requireFolder,
  sameValues,
  summaryOf,
  unreadableCodeKey,
} from "./item-helpers"
import { type ItemOutcome, savedItem } from "./item-outcomes"
import type { VaultKeys } from "./keys"
import type { PasskeyUnlockRequest } from "./passkey-login"
import { collectVaultPasskeys, hasExcludedPasskey } from "./passkeys"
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

/** Whether the vault's note with this ID has this text. */
function hasNoteText(vault: Vault, noteId: string, text: string): boolean {
  const cipher = vault.noteCiphers.find(
    (saved) => valueAt(saved, "Id") === noteId,
  )
  return (
    cipher !== undefined && decryptDetails(cipher, vault.keys).notes === text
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
  private readonly listeners = new Set<(lockedVaultId?: string) => void>()
  private readonly sessions: AccountSessions
  private readonly cache: VaultCache
  private readonly signInFlow: SignInFlow

  constructor(private readonly loadCrypto: () => Promise<VaultCrypto>) {
    this.sessions = new AccountSessions(loadCrypto, (accountId) =>
      this.cache.forget(accountId),
    )
    this.cache = new VaultCache(this.sessions, loadCrypto, () => this.changed())
    this.signInFlow = new SignInFlow(
      loadCrypto,
      (server, endpoints, signedIn) =>
        this.finishSignIn(server, endpoints, signedIn),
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
          syncedAt: (await loadSyncedAt(account.id)) ?? undefined,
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
  ): Promise<SignInOutcome> {
    return this.signInFlow.signIn(server, credentials, endpoints)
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

  securityKeyChallenge(): Promise<SecurityKeyChallenge> {
    return this.signInFlow.securityKeyChallenge()
  }

  pendingSignIn(): Promise<PendingSignInView | null> {
    return this.signInFlow.pendingSignIn()
  }

  cancelSignIn(): Promise<void> {
    return this.signInFlow.cancelSignIn()
  }

  sendEmailCode(): Promise<void> {
    return this.signInFlow.sendEmailCode()
  }

  submitSecondStep(
    ...step: Parameters<SignInFlow["submitSecondStep"]>
  ): Promise<string> {
    return this.signInFlow.submitSecondStep(...step)
  }

  private async finishSignIn(
    ...signedIn: Parameters<AccountSessions["establish"]>
  ): Promise<string> {
    const accountId = await this.sessions.establish(...signedIn)
    this.changed()
    await this.cache.sync(accountId).catch(() => {})
    return accountId
  }

  /** Unlocks one account with its master password; other accounts keep their state. */
  async unlock(accountId: string, password: string): Promise<void> {
    await this.sessions.unlock(accountId, password)
    this.changed()
    void this.cache.sync(accountId).catch(() => {})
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
  async unlockWithPasskey(
    accountId: string,
    credentialId: string,
    prfOutput: Uint8Array<ArrayBuffer> | null,
  ): Promise<void> {
    await this.sessions.unlockWithPasskey(accountId, credentialId, prfOutput)
    this.changed()
    void this.cache.sync(accountId).catch(() => {})
  }

  async lock(vaultId: string): Promise<void> {
    await this.sessions.lock(accountIdOfVault(vaultId))
    this.changed(vaultId)
  }

  async lockAll(): Promise<void> {
    for (const account of await loadAccounts()) {
      await this.sessions.lock(account.id)
      this.changed(vaultIdOf(account.id))
    }
  }

  async signOut(accountId: string): Promise<void> {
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

  sync(accountId: string): Promise<void> {
    return this.cache.sync(accountId)
  }

  /**
   * Refreshes every unlocked account at once, so a server that does not answer holds up no other
   * account. Throws the first failure in account order once all have finished.
   */
  async syncAll(): Promise<void> {
    const accounts = await loadAccounts()
    const results = await Promise.allSettled(
      accounts.map(async (account) => {
        if (!(await loadSession(account.id))) return
        await this.cache.sync(account.id)
      }),
    )
    const failure = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    )
    if (failure) throw failure.reason
  }

  private vaultOf(vaultId: string, passive = false): Promise<Vault> {
    return this.cache.vault(accountIdOfVault(vaultId), passive)
  }

  /**
   * Opens an item that asks for the master password again, for a few minutes, once the password
   * proves right. The password is checked here as an unlock checks it; nothing is sent anywhere.
   */
  async passReprompt(
    vaultId: string,
    itemId: string,
    password: string,
  ): Promise<void> {
    const accountId = accountIdOfVault(vaultId)
    const { items, notes, trashed, archived } = await this.vaultOf(vaultId)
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
  private async write(
    vaultId: string,
    send: (access: WriteAccess) => Promise<ItemOutcome | null>,
  ): Promise<void> {
    const accountId = accountIdOfVault(vaultId)
    const account = await this.sessions.account(accountId)
    const outcome = await send({
      api: apiOf(account),
      accessToken: await this.sessions.accessToken(account),
      account,
    })
    await this.cache.applyChange(accountId, outcome)
  }

  /** The first saved address accepted by the site's match rule. */
  private async pageMatcher(page: URL): Promise<UriMatcherFactory> {
    const settings = await getSettings()
    const { defaultMatch } = siteSettingsFor(settings, page.hostname)
    return (vaultDomains) => {
      const options = {
        defaultMatch,
        equivalentDomains: [...settings.equivalentDomains, ...vaultDomains],
      }
      return (uris) => {
        const address = uris.find(({ uri, match }) =>
          uriMatches(uri, match, page, options),
        )
        if (!address) return undefined
        return { uri: address.uri, match: address.match ?? defaultMatch }
      }
    }
  }

  /** The vault's logins for the page, by their saved addresses and the site's match rule. */
  private async matching(
    vaultId: string,
    page: URL,
  ): Promise<{ vault: Vault; items: LoginItem[] }> {
    const vault = await this.vaultOf(vaultId)
    const matches = (await this.pageMatcher(page))(vault.equivalentDomains)
    const items = vault.items.filter((item) => matches(item.uris))
    return { vault, items }
  }

  async logins(
    vaultId: string,
    page: URL,
    options?: ListOptions,
  ): Promise<LoginSummary[]> {
    const matches = await this.cache.matchingLogins(
      accountIdOfVault(vaultId),
      options?.passive ?? false,
      await this.pageMatcher(page),
    )
    return matches.map(({ item, address }) =>
      summaryOf({
        ...item,
        // A regular expression isn't a saved hostname.
        uris: address.match === MatchType.RegularExpression ? [] : [address],
      }),
    )
  }

  async search(vaultId: string, query: string): Promise<LoginSummary[]> {
    const { items, groups } = await this.vaultOf(vaultId)
    const folderNames = new Map(
      groups.folders.map((folder) => [folder.id, folder.name]),
    )
    return items
      .filter((item) =>
        matchesQuery(
          item,
          query,
          item.grouping.folderId
            ? (folderNames.get(item.grouping.folderId) ?? "")
            : "",
        ),
      )
      .sort((first, second) => first.name.localeCompare(second.name))
      .map(summaryOf)
  }

  /** Every login and note of the account, as the popup lists them when browsing the vault. */
  async allItems(vaultId: string): Promise<VaultContents> {
    const { items, notes, groups, trashed, archived } =
      await this.vaultOf(vaultId)
    return {
      logins: items.map(summaryOf),
      notes: notes.map(noteSummaryOf),
      groups,
      trashed,
      archived,
    }
  }

  async searchNotes(vaultId: string, query: string): Promise<NoteSummary[]> {
    const { notes, groups } = await this.vaultOf(vaultId)
    const folderNames = new Map(
      groups.folders.map((folder) => [folder.id, folder.name]),
    )
    return notes
      .filter((note) => {
        const folderName = note.grouping.folderId
          ? (folderNames.get(note.grouping.folderId) ?? "")
          : ""
        return textMatchesQuery(
          [note.name, folderName, note.searchableText].join("\n"),
          query,
        )
      })
      .sort((first, second) => first.name.localeCompare(second.name))
      .map(noteSummaryOf)
  }

  private async noteEntry(
    vaultId: string,
    noteId: string,
  ): Promise<{
    vault: Vault
    note: NoteItem
    cipher: Record<string, unknown>
  }> {
    const vault = await this.vaultOf(vaultId)
    const cipher =
      vault.noteCiphers.find(
        (candidate) => valueAt(candidate, "Id") === noteId,
      ) ??
      vault.trashedCiphers.find(
        (candidate) =>
          valueAt(candidate, "Id") === noteId &&
          valueAt(candidate, "Type") === CIPHER_TYPE_SECURE_NOTE,
      ) ??
      vault.archivedCiphers.find(
        (candidate) =>
          valueAt(candidate, "Id") === noteId &&
          valueAt(candidate, "Type") === CIPHER_TYPE_SECURE_NOTE,
      )
    const note =
      vault.notes.find((candidate) => candidate.id === noteId) ??
      (cipher ? decryptNote(cipher, vault.keys) : undefined)
    if (!note || !cipher) throw new VaultError("Unknown note", "notFound")
    return { vault, note: await withPass(vaultId, note), cipher }
  }

  /** The login or note an item ID names. */
  private async anyItem(
    vaultId: string,
    itemId: string,
  ): Promise<{
    vault: Vault
    item: RepromptItem
    cipher: Record<string, unknown>
  }> {
    const { notes, trashedCiphers, archivedCiphers } =
      await this.vaultOf(vaultId)
    const isNote =
      notes.some((candidate) => candidate.id === itemId) ||
      trashedCiphers.some(
        (candidate) =>
          valueAt(candidate, "Id") === itemId &&
          valueAt(candidate, "Type") === CIPHER_TYPE_SECURE_NOTE,
      ) ||
      archivedCiphers.some(
        (candidate) =>
          valueAt(candidate, "Id") === itemId &&
          valueAt(candidate, "Type") === CIPHER_TYPE_SECURE_NOTE,
      )
    if (!isNote) return this.pageItem(vaultId, itemId, null)
    const { vault, note, cipher } = await this.noteEntry(vaultId, itemId)
    return { vault, item: note, cipher }
  }

  async note(vaultId: string, noteId: string): Promise<NoteDetails> {
    const { vault, note, cipher } = await this.noteEntry(vaultId, noteId)
    const details = decryptDetails(cipher, vault.keys)
    const inactive =
      Boolean(valueAt(cipher, "DeletedDate")) ||
      Boolean(valueAt(cipher, "ArchivedDate"))
    return {
      name: note.name,
      location: itemLocation(vault.groups, note.grouping),
      // Like a login's secrets, a re-prompted note's contents stay in Bitwarden's own apps.
      text: note.reprompt ? undefined : details.notes,
      customFields: note.reprompt ? undefined : details.customFields,
      withheld: note.reprompt,
      editable: isEditable(note, cipher),
      favorite: inactive ? undefined : note.favorite,
      created: details.created,
      modified: details.modified,
    }
  }

  async editableNote(vaultId: string, noteId: string): Promise<EditableNote> {
    const { vault, note, cipher } = await this.noteEntry(vaultId, noteId)
    refuseEdit(note, cipher)
    return editableNoteOf(vault.keys, note, cipher)
  }

  async saveNote(
    vaultId: string,
    note: EditableNote,
    attempt?: string,
  ): Promise<void> {
    const { keys, groups } = await this.vaultOf(vaultId)
    const folderId = requireFolder(groups, note.folderId ?? null)
    const organizationId = note.organizationId ?? null
    const collectionIds = organizationId
      ? checkedCollections(groups, organizationId, note.collectionIds ?? [])
      : []
    const copies = {
      current: () => this.storedNoteCopies(vaultId, note),
      afterSync: async () => {
        await this.refresh(vaultId)
        return this.storedNoteCopies(vaultId, note)
      },
    }
    const create = () =>
      this.write(vaultId, async ({ api, accessToken, account }) =>
        savedItem(
          await createOwnedCipher(
            api,
            accessToken,
            newNoteRequest(
              { ...note, folderId, organizationId },
              keys,
              account.userId,
            ),
            organizationId,
            collectionIds,
          ),
        ),
      )
    if (attempt === undefined) await create()
    else await createUnlessStored(vaultId, attempt, copies, create)
  }

  /** IDs of the vault's notes with the note's name and text. */
  private async storedNoteCopies(
    vaultId: string,
    note: EditableNote,
  ): Promise<string[]> {
    const vault = await this.vaultOf(vaultId)
    return vault.notes
      .filter(
        (candidate) =>
          candidate.name === note.name &&
          hasNoteText(vault, candidate.id, note.text),
      )
      .map((candidate) => candidate.id)
  }

  /** Saves the parts of the note that differ from what is saved. */
  async editNote(
    vaultId: string,
    noteId: string,
    next: EditableNote,
  ): Promise<void> {
    const { vault, note, cipher } = await this.noteEntry(vaultId, noteId)
    refuseEdit(note, cipher)
    const current = editableNoteOf(vault.keys, note, cipher)
    const changed: ItemChange = {}
    if (next.name !== current.name) changed.name = next.name
    if (next.text !== current.text) changed.notes = next.text
    if (!sameValues(next.customFields, current.customFields))
      changed.customFields = next.customFields
    if (next.folderId !== undefined && next.folderId !== current.folderId) {
      changed.folderId = requireFolder(vault.groups, next.folderId)
    }
    if (next.reprompt !== undefined && next.reprompt !== current.reprompt)
      changed.reprompt = next.reprompt
    await this.change(vaultId, vault.keys, cipher, changed)
  }

  /**
   * A login with its encrypted item. With a page, only an active login of that page is found;
   * without one, any login of the vault (trashed ones included), for Keyward's own views.
   */
  private async pageItem(
    vaultId: string,
    loginId: string,
    page: URL | null,
  ): Promise<{
    vault: Vault
    item: LoginItem
    cipher: Record<string, unknown>
  }> {
    if (page) {
      const { vault, items } = await this.matching(vaultId, page)
      const item = items.find((candidate) => candidate.id === loginId)
      const cipher = vault.ciphers.find(
        (candidate) => valueAt(candidate, "Id") === loginId,
      )
      if (!item || !cipher)
        throw new VaultError("The login does not match this page", "notFound")
      return { vault, item: await withPass(vaultId, item), cipher }
    }
    const vault = await this.vaultOf(vaultId)
    const cipher =
      vault.ciphers.find((candidate) => valueAt(candidate, "Id") === loginId) ??
      vault.trashedCiphers.find(
        (candidate) =>
          valueAt(candidate, "Id") === loginId &&
          valueAt(candidate, "Type") === CIPHER_TYPE_LOGIN,
      ) ??
      vault.archivedCiphers.find(
        (candidate) =>
          valueAt(candidate, "Id") === loginId &&
          valueAt(candidate, "Type") === CIPHER_TYPE_LOGIN,
      )
    const item =
      vault.items.find((candidate) => candidate.id === loginId) ??
      (cipher ? decryptLogin(cipher, vault.keys) : undefined)
    if (!item || !cipher)
      throw new VaultError("The login does not match this page", "notFound")
    return { vault, item: await withPass(vaultId, item), cipher }
  }

  async credential(
    vaultId: string,
    loginId: string,
    page: URL | null,
  ): Promise<Credential> {
    const { vault, item, cipher } = await this.pageItem(vaultId, loginId, page)
    refuseReprompt(item)
    const { customFields } = decryptDetails(cipher, vault.keys)
    const password = decryptPassword(cipher, vault.keys)
    const hasHttpsUri =
      page !== null &&
      item.uris.some(({ uri }) => {
        const trimmed = uri.trim()
        if (!/^https:\/\//i.test(trimmed)) return false
        const savedHost = hostOfSavedUri(trimmed)
        return (
          savedHost !== null &&
          siteDomainOf(savedHost) === siteDomainOf(page.hostname)
        )
      })
    return {
      username: item.username,
      password,
      fields: fillFields(customFields, { username: item.username, password }),
      ...(hasHttpsUri ? { hasHttpsUri: true } : {}),
    }
  }

  async details(
    vaultId: string,
    loginId: string,
    page: URL | null,
  ): Promise<LoginDetails> {
    const { vault, item, cipher } = await this.pageItem(vaultId, loginId, page)
    const details = decryptDetails(cipher, vault.keys)
    return {
      username: item.username,
      name: item.name,
      location: itemLocation(vault.groups, item.grouping),
      uris: item.uris.map(({ uri }) => uri).filter((uri) => uri !== ""),
      // Notes, fields and earlier passwords may hold secrets too, so a re-prompted item keeps them back.
      notes: item.reprompt ? undefined : details.notes || undefined,
      customFields: item.reprompt ? undefined : details.customFields,
      pastPasswordCount: item.reprompt ? undefined : details.pastPasswordCount,
      hasCode: item.hasTotp,
      secretsWithheld: item.reprompt,
      editable: isEditable(item, cipher),
      favorite: valueAt(cipher, "DeletedDate") ? undefined : item.favorite,
      created: details.created,
      modified: details.modified,
      passwordModified: details.passwordModified,
      hasPasskey: details.hasPasskey,
      passkeys: item.reprompt
        ? undefined
        : decryptFido2Credentials(cipher, vault.keys).map((credential) => ({
            credentialId: credential.credentialId,
            rpId: credential.rpId,
            userName: credential.userName || item.username,
            userDisplayName:
              credential.userDisplayName || credential.userName || item.name,
            creationDate: credential.creationDate,
          })),
    }
  }

  async passwordHistory(
    vaultId: string,
    loginId: string,
  ): Promise<PastPassword[]> {
    const { vault, item, cipher } = await this.pageItem(vaultId, loginId, null)
    refuseReprompt(item)
    return decryptPasswordHistory(cipher, vault.keys)
  }

  async codeLogins(vaultId: string, page: URL): Promise<LoginSummary[]> {
    return (await this.logins(vaultId, page)).filter((login) => login.hasCode)
  }

  async oneTimeCode(
    vaultId: string,
    loginId: string,
    page: URL | null,
  ): Promise<OneTimeCode> {
    const { vault, item, cipher } = await this.pageItem(vaultId, loginId, page)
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
  ): Promise<void> {
    if (!loginId) throw new VaultError("No login was chosen", "invalidInput")
    requireCodeKey(key)
    const { vault, item, cipher } = await this.pageItem(vaultId, loginId, page)
    refuseReprompt(item)
    await this.change(vaultId, vault.keys, cipher, { totp: key })
  }

  async editable(vaultId: string, loginId: string): Promise<EditableLogin> {
    const { vault, item, cipher } = await this.pageItem(vaultId, loginId, null)
    refuseEdit(item, cipher)
    return editableLoginOf(vault.keys, item, cipher)
  }

  /** Saves the fields that differ from the item's; an unchanged password stays out of the history. */
  async edit(
    vaultId: string,
    loginId: string,
    change: LoginEdit,
  ): Promise<void> {
    const { vault, item, cipher } = await this.pageItem(vaultId, loginId, null)
    refuseEdit(item, cipher)
    if (change.folderId !== undefined)
      requireFolder(vault.groups, change.folderId)
    const changed = loginChanges(
      editableLoginOf(vault.keys, item, cipher),
      change,
    )
    await this.change(vaultId, vault.keys, cipher, changed)
  }

  setFavorite(
    vaultId: string,
    itemId: string,
    favorite: boolean,
  ): Promise<void> {
    return this.updatePersonalFields(vaultId, itemId, { favorite })
  }

  private readonly collectionChanges = serialQueue()

  addToCollection(
    vaultId: string,
    itemId: string,
    collectionId: string,
  ): Promise<void> {
    return this.changeCollection(vaultId, itemId, collectionId, true)
  }

  removeFromCollection(
    vaultId: string,
    itemId: string,
    collectionId: string,
  ): Promise<void> {
    return this.changeCollection(vaultId, itemId, collectionId, false)
  }

  private changeCollection(
    vaultId: string,
    itemId: string,
    collectionId: string,
    add: boolean,
  ): Promise<void> {
    return this.collectionChanges(async () => {
      const { vault, item, cipher } = await this.anyItem(vaultId, itemId)
      const target = vault.groups.collections.find(
        (entry) => entry.id === collectionId,
      )
      if (!target) throw new VaultError("Unknown collection", "notFound")
      const check = (record: Record<string, unknown>) => {
        refuseEdit(item, record)
        if (
          target.readOnly ||
          valueAt(record, "Id") !== itemId ||
          valueAt(record, "OrganizationId") !== target.organizationId ||
          valueAt(record, "ViewPassword") === false ||
          valueAt(record, "ArchivedDate") ||
          (valueAt(record, "Reprompt") ?? 0) !==
            (valueAt(cipher, "Reprompt") ?? 0)
        )
          throw new VaultError("Cannot share this item", "notEditable")
      }
      check(cipher)
      await this.write(vaultId, async ({ api, accessToken, account }) => {
        // The endpoint replaces the whole membership list. Never derive it from a filtered popup or an old sync.
        const current = await api.cipherDetails(accessToken, itemId)
        check(current)
        const ids = valueAt(current, "CollectionIds")
        if (!isStringArray(ids))
          throw new VaultError(
            "Missing collection memberships",
            "bitwarden.noData",
          )
        if (ids.includes(collectionId) === add)
          return savedItem(current, itemId)
        const next = add
          ? [...ids, collectionId]
          : ids.filter((id) => id !== collectionId)
        if (
          !add &&
          !vault.groups.collections.some(
            (entry) =>
              entry.organizationId === target.organizationId &&
              next.includes(entry.id),
          )
        ) {
          throw new VaultError(
            "Keep at least one visible collection",
            "notEditable",
          )
        }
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
      })
    })
  }

  moveToFolder(
    vaultId: string,
    itemId: string,
    fromFolderId: string | null,
    folderId: string | null,
  ): Promise<void> {
    return this.updatePersonalFields(vaultId, itemId, {
      fromFolderId,
      folderId,
    })
  }

  /** Bitwarden replaces both personal fields together, including on shared items. */
  private async updatePersonalFields(
    vaultId: string,
    itemId: string,
    change:
      | { favorite: boolean }
      | { fromFolderId: string | null; folderId: string | null },
  ): Promise<void> {
    const { vault, cipher } = await this.anyItem(vaultId, itemId)
    if (valueAt(cipher, "DeletedDate"))
      throw new VaultError("The item is in the trash", "notEditable")
    const current = valueAt(cipher, "FolderId")
    let folderId = typeof current === "string" && current ? current : null
    let favorite = valueAt(cipher, "Favorite") === true
    if ("folderId" in change) {
      if (valueAt(cipher, "ArchivedDate") || change.fromFolderId !== folderId)
        throw new VaultError("The item was archived or moved", "notEditable")
      if (change.folderId === folderId) return
      folderId = requireFolder(vault.groups, change.folderId)
    } else {
      favorite = change.favorite
    }
    await this.write(vaultId, async ({ api, accessToken }) =>
      savedItem(
        await api.updateCipherPartial(accessToken, itemId, {
          folderId,
          favorite,
        }),
        itemId,
      ),
    )
  }

  /** A trashed item Keyward may restore or delete. */
  private async trashedItem(
    vaultId: string,
    itemId: string,
  ): Promise<TrashedItem> {
    const { trashed } = await this.vaultOf(vaultId)
    const item = trashed.find((candidate) => candidate.id === itemId)
    if (!item) throw new VaultError("Not in the trash", "notFound")
    if (!item.editable) throw new VaultError("Read-only item", "notEditable")
    return item
  }

  async restore(vaultId: string, itemId: string): Promise<void> {
    await this.trashedItem(vaultId, itemId)
    await this.write(vaultId, async ({ api, accessToken }) =>
      savedItem(await api.restoreCipher(accessToken, itemId), itemId),
    )
  }

  async purge(vaultId: string, itemId: string): Promise<void> {
    await this.trashedItem(vaultId, itemId)
    await this.write(vaultId, async ({ api, accessToken }) => {
      await api.deleteCipher(accessToken, itemId)
      return { kind: "purged", id: itemId }
    })
  }

  async remove(vaultId: string, itemId: string): Promise<void> {
    const { item, cipher } = await this.anyItem(vaultId, itemId)
    refuseEdit(item, cipher)
    await this.write(vaultId, async ({ api, accessToken }) => {
      await api.trashCipher(accessToken, itemId)
      return { kind: "trashed", id: itemId }
    })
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
  ): Promise<void> {
    const { vault, item, cipher } = await this.pageItem(vaultId, loginId, null)
    refuseEdit(item, cipher)
    const existing = decryptFido2Credentials(cipher, vault.keys)
    const remaining = existing.filter(
      (credential) => credential.credentialId !== credentialId,
    )
    if (remaining.length === existing.length)
      throw new VaultError("Passkey not found", "notFound")
    await this.change(vaultId, vault.keys, cipher, {
      fido2Credentials: remaining,
    })
  }

  /** Sends a change of an item; a change without fields sends nothing. */
  private async change(
    vaultId: string,
    keys: VaultKeys,
    cipher: Record<string, unknown>,
    change: ItemChange,
  ): Promise<void> {
    if (!Object.keys(change).length) return
    const id = String(valueAt(cipher, "Id"))
    await this.write(vaultId, async ({ api, accessToken, account }) =>
      savedItem(
        await api.updateCipher(
          accessToken,
          id,
          await itemUpdateRequest(cipher, change, keys, account.userId),
        ),
        id,
      ),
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
  ): Promise<ExistingLogin | null> {
    const { vault, items } = await this.matching(vaultId, page)
    const found = items.find((candidate) => candidate.username === username)
    if (!found) return null
    const item = await withPass(vaultId, found)
    const cipher = vault.ciphers.find(
      (saved) => valueAt(saved, "Id") === item.id,
    )
    const savedPassword = cipher
      ? decryptPassword(cipher, vault.keys)
      : undefined
    return {
      loginId: item.id,
      samePassword:
        savedPassword === undefined ? undefined : savedPassword === password,
      ...(savedPassword &&
      hasAppendedCode(page.hostname, password, savedPassword)
        ? { appendedCode: true }
        : {}),
      editable: cipher !== undefined && isEditable(item, cipher),
    }
  }

  async folders(vaultId: string): Promise<Folder[]> {
    const { groups } = await this.vaultOf(vaultId)
    return groups.folders
  }

  async groups(vaultId: string): Promise<VaultGroups> {
    const { groups } = await this.vaultOf(vaultId)
    return groups
  }

  async createFolder(vaultId: string, name: string): Promise<Folder> {
    const trimmed = name.trim()
    if (!trimmed)
      throw new VaultError("Folder name cannot be empty", "invalidInput")
    const { keys } = await this.vaultOf(vaultId)
    const encrypted = keys.encrypt(trimmed, keys.userKey)
    if (!encrypted)
      throw new VaultError("Folder name cannot be empty", "invalidInput")
    let createdId = ""
    await this.write(vaultId, async ({ api, accessToken }) => {
      const response = await api.createFolder(accessToken, encrypted)
      createdId = String(valueAt(response, "Id") ?? "")
      return null
    })
    return { id: createdId, name: trimmed }
  }

  async renameFolder(
    vaultId: string,
    folderId: string,
    name: string,
  ): Promise<void> {
    const trimmed = name.trim()
    if (!trimmed)
      throw new VaultError("Folder name cannot be empty", "invalidInput")
    const { keys, groups } = await this.vaultOf(vaultId)
    requireFolder(groups, folderId)
    const encrypted = keys.encrypt(trimmed, keys.userKey)
    if (!encrypted)
      throw new VaultError("Folder name cannot be empty", "invalidInput")
    await this.write(vaultId, async ({ api, accessToken }) => {
      await api.updateFolder(accessToken, folderId, encrypted)
      return null
    })
  }

  async deleteFolder(vaultId: string, folderId: string): Promise<void> {
    const { groups } = await this.vaultOf(vaultId)
    requireFolder(groups, folderId)
    await this.write(vaultId, async ({ api, accessToken }) => {
      await api.deleteFolder(accessToken, folderId)
      return null
    })
  }

  async clone(vaultId: string, itemId: string): Promise<void> {
    const { vault, item, cipher } = await this.anyItem(vaultId, itemId)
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
    await this.write(vaultId, async ({ api, accessToken, account }) =>
      savedItem(
        await createOwnedCipher(
          api,
          accessToken,
          cloneCipherRequest(cipher, vault.keys, account.userId, cloneName),
          ownerOrgId,
          collectionIds,
        ),
      ),
    )
  }

  async archive(vaultId: string, itemId: string): Promise<void> {
    const { item, cipher } = await this.anyItem(vaultId, itemId)
    refuseEdit(item, cipher)
    await this.write(vaultId, async ({ api, accessToken }) =>
      savedItem(await api.archiveCipher(accessToken, itemId), itemId),
    )
  }

  async unarchive(vaultId: string, itemId: string): Promise<void> {
    const { archived } = await this.vaultOf(vaultId)
    const item = archived.find((candidate) => candidate.id === itemId)
    if (!item) throw new VaultError("Not in the archive", "notFound")
    if (!item.editable) throw new VaultError("Read-only item", "notEditable")
    await this.write(vaultId, async ({ api, accessToken }) =>
      savedItem(await api.unarchiveCipher(accessToken, itemId), itemId),
    )
  }

  async save(
    vaultId: string,
    login: NewLogin,
    attempt?: string,
  ): Promise<void> {
    const { keys, groups } = await this.vaultOf(vaultId)
    const details = login.details
    const totp = details?.totp.trim() ?? ""
    if (totp) requireCodeKey(totp)
    const folderId = requireFolder(groups, details?.folderId ?? null)
    const organizationId = details?.organizationId ?? null
    const collectionIds = organizationId
      ? checkedCollections(groups, organizationId, details?.collectionIds ?? [])
      : []
    const copies = {
      current: () => this.storedCopies(vaultId, login),
      afterSync: async () => {
        await this.refresh(vaultId)
        return this.storedCopies(vaultId, login)
      },
    }
    const create = () =>
      this.write(vaultId, async ({ api, accessToken, account }) =>
        savedItem(
          await createOwnedCipher(
            api,
            accessToken,
            newLoginRequest(
              {
                name: details?.name.trim() || login.url.hostname,
                username: login.username,
                password: login.password,
                uri: login.url.origin,
                uris: details?.uris,
                notes: details?.notes,
                totp,
                customFields: details?.customFields,
                folderId,
                reprompt: details?.reprompt,
                organizationId,
                fido2Credentials: details?.fido2Credentials,
              },
              keys,
              account.userId,
            ),
            organizationId,
            collectionIds,
          ),
        ),
      )
    if (attempt === undefined) await create()
    else await createUnlessStored(vaultId, attempt, copies, create)
  }

  /** IDs of the vault's logins for the login's site with its username and password. */
  private async storedCopies(
    vaultId: string,
    login: NewLogin,
  ): Promise<string[]> {
    const { vault, items } = await this.matching(vaultId, login.url)
    return items
      .filter(
        (item) =>
          item.username === login.username &&
          hasPassword(vault, item.id, login.password),
      )
      .map((item) => item.id)
  }

  /** Brings the account's stored items up to date with the server. */
  async refresh(vaultId: string): Promise<void> {
    await this.cache.refreshIfChanged(accountIdOfVault(vaultId))
  }

  async update(
    vaultId: string,
    loginId: string,
    login: NewLogin,
  ): Promise<string> {
    const { vault, item, cipher } = await this.pageItem(vaultId, loginId, null)
    refuseEdit(item, cipher)
    const changes: ItemChange = { password: login.password }
    if (login.username && login.username !== item.username)
      changes.username = login.username
    const username = changes.username ?? item.username
    try {
      await this.change(vaultId, vault.keys, cipher, changes)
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
        ).catch(() => false))
      if (!changedAnyway) throw error
    }
    return loginId
  }

  /** Whether the vault, synced again, has the login with this username and password. */
  private async changedOnServer(
    vaultId: string,
    loginId: string,
    username: string,
    password: string,
  ): Promise<boolean> {
    await this.refresh(vaultId)
    const synced = await this.vaultOf(vaultId)
    const item = synced.items.find((candidate) => candidate.id === loginId)
    return item?.username === username && hasPassword(synced, loginId, password)
  }

  /**
   * Audits all unlocked Bitwarden vaults locally for weak, reused, and HTTP-only login passwords.
   * Performs no network requests and skips reprompt-protected items.
   */
  async securityAudit(): Promise<SecurityAuditReport> {
    const allVaults = await this.vaults()
    const ready = await Promise.all(
      allVaults
        .filter((vault) => vault.status === "ready")
        .map(async (info) => ({ info, vault: await this.vaultOf(info.id) })),
    )
    return runSecurityAudit(ready, summaryOf)
  }

  /**
   * A text the account keeps for Keyward, such as a service's API key: stored encrypted with its
   * user key, readable only while it is unlocked, and removed when it signs out. Null when the
   * account has none of that name, or when it was encrypted with a user key the account no
   * longer has.
   */
  async readSecret(accountId: string, name: string): Promise<string | null> {
    const { userKey } = await this.sessions.unlockedSession(accountId)
    const encrypted = await loadSecret(accountId, name)
    if (encrypted === null) return null
    const vaultCrypto = await this.loadCrypto()
    try {
      return vaultCrypto.decryptString(
        encrypted,
        Uint8Array.fromBase64(userKey),
      )
    } catch {
      return null
    }
  }

  async writeSecret(
    accountId: string,
    name: string,
    plain: string,
  ): Promise<void> {
    const { userKey } = await this.sessions.unlockedSession(accountId)
    const vaultCrypto = await this.loadCrypto()
    await saveSecret(
      accountId,
      name,
      vaultCrypto.encryptString(plain, Uint8Array.fromBase64(userKey)),
    )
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
  ): Promise<{ passkeys: PasskeyOption[]; lockedVaults: VaultInfo[] }> {
    const allowSet =
      allowCredentials.length > 0
        ? new Set(allowCredentials.map((descriptor) => descriptor.id))
        : null
    const passkeys: PasskeyOption[] = []
    const lockedVaults: VaultInfo[] = []

    for (const vaultInfo of within) {
      if (vaultInfo.status === "locked") {
        lockedVaults.push(vaultInfo)
        continue
      }
      if (vaultInfo.status !== "ready") continue
      const vault = await this.vaultOf(vaultInfo.id)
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
  ): Promise<{
    saveTargets: {
      vault: VaultInfo
      existingLogins: { id: string; title: string; username: string }[]
    }[]
    lockedVaults: VaultInfo[]
  }> {
    const saveTargets: {
      vault: VaultInfo
      existingLogins: { id: string; title: string; username: string }[]
    }[] = []
    const lockedVaults: VaultInfo[] = []

    for (const vaultInfo of within) {
      if (vaultInfo.status === "locked") {
        lockedVaults.push(vaultInfo)
        continue
      }
      if (vaultInfo.status !== "ready") continue
      const { vault, items } = await this.matching(vaultInfo.id, page)
      const cipherById = ciphersById(vault.ciphers)
      const existingLogins = items
        .filter((item) => {
          const cipher = cipherById.get(item.id)
          return cipher !== undefined && isEditable(item, cipher)
        })
        .map((item) => ({
          id: item.id,
          title: item.name,
          username: item.username,
        }))
      saveTargets.push({ vault: vaultInfo, existingLogins })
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
  ): Promise<SerializedGetResult> {
    requireWithin(vaultId, within)
    const { vault, item, cipher } = await this.pageItem(vaultId, loginId, null)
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
    if (nextCounter > 0 && isEditable(item, cipher)) {
      const updated = storedCredentials.map((stored) =>
        stored === target
          ? { ...stored, counter: String(nextCounter) }
          : stored,
      )
      await this.change(vaultId, vault.keys, cipher, {
        fido2Credentials: updated,
      }).catch(() => {})
    }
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
  ): Promise<SerializedCreateResult> {
    requireWithin(vaultId, within)
    const vault = await this.vaultOf(vaultId)
    if (hasExcludedPasskey(vault, request.rpId, request.excludeCredentials)) {
      throw new VaultError(
        "A passkey for this account already exists in this vault",
        "invalidInput",
      )
    }

    const { stored, credential } = await createPasskeyCredential(request)

    if (loginId) {
      const { item, cipher } = await this.pageItem(vaultId, loginId, null)
      refuseEdit(item, cipher)
      const existing = decryptFido2Credentials(cipher, vault.keys)
      await this.change(vaultId, vault.keys, cipher, {
        fido2Credentials: [...existing, stored],
      })
    } else {
      await this.write(vaultId, async ({ api, accessToken, account }) =>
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
      )
    }

    return credential
  }
}
