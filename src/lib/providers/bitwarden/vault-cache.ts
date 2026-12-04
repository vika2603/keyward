import {
  type ArchivedItem,
  type TrashedItem,
  VaultError,
  type VaultGroups,
} from "../types"
import { type AccountSessions, apiOf } from "./account-session"
import {
  loadSync,
  loadSyncState,
  markSynced,
  saveSync,
  touchAccount,
  updateSync,
} from "./account-store"
import { valueAt } from "./api"
import type { VaultCrypto } from "./crypto"
import {
  archivedCiphers,
  decryptArchived,
  decryptEquivalentDomains,
  decryptGroups,
  decryptLogin,
  decryptNote,
  decryptTrashed,
  type LoginItem,
  loginCiphers,
  type NoteItem,
  noteCiphers,
  trashedCiphers,
} from "./decrypt"
import { applyOutcome, type ItemOutcome } from "./item-outcomes"
import { VaultKeys } from "./keys"

/** Synced data older than this is refreshed in the background when it is used. */
const SYNC_MAX_AGE_MS = 5 * 60_000

/** An unlocked account's items, decrypted as far as lists need, with the encrypted items they came from. */
export interface Vault {
  /** The version of the stored sync the items were decrypted from. */
  version: string
  keys: VaultKeys
  groups: VaultGroups
  /** Global and custom equivalent domain groups sent by the Bitwarden server. */
  equivalentDomains: string[][]
  trashed: TrashedItem[]
  trashedCiphers: Record<string, unknown>[]
  archived: ArchivedItem[]
  archivedCiphers: Record<string, unknown>[]
  items: LoginItem[]
  ciphers: Record<string, unknown>[]
  notes: NoteItem[]
  noteCiphers: Record<string, unknown>[]
}

/** Decrypts each cipher; one that cannot be decrypted is left out rather than failing the list. */
function decryptEach<T>(
  ciphers: Record<string, unknown>[],
  decrypt: (cipher: Record<string, unknown>) => T,
): T[] {
  const decrypted: T[] = []
  for (const cipher of ciphers) {
    try {
      decrypted.push(decrypt(cipher))
    } catch {
      // An item that cannot be read is skipped.
    }
  }
  return decrypted
}

/** The list with the entry `isReplaced` picks replaced by `replacements`, in its place or at the end. */
function replacedIn<T>(
  list: readonly T[],
  isReplaced: (entry: T) => boolean,
  replacements: readonly T[],
): T[] {
  const index = list.findIndex(isReplaced)
  if (index < 0) return [...list, ...replacements]
  return [...list.slice(0, index), ...replacements, ...list.slice(index + 1)]
}

/**
 * The vault with the item `id` replaced by `cipher`, or left out when it is null. Only that item is
 * decrypted, and it goes to the lists a full decryption would put it in.
 */
function withItem(
  vault: Vault,
  id: string,
  cipher: Record<string, unknown> | null,
  version: string,
): Vault {
  const single = { Ciphers: cipher ? [cipher] : [] }
  const login = loginCiphers(single)
  const note = noteCiphers(single)
  const trashed = trashedCiphers(single)
  const archived = archivedCiphers(single)
  const isCipher = (entry: Record<string, unknown>) =>
    valueAt(entry, "Id") === id
  const isItem = (entry: { id: string }) => entry.id === id
  const { keys } = vault
  return {
    ...vault,
    version,
    ciphers: replacedIn(vault.ciphers, isCipher, login),
    items: replacedIn(
      vault.items,
      isItem,
      decryptEach(login, (entry) => decryptLogin(entry, keys)),
    ),
    noteCiphers: replacedIn(vault.noteCiphers, isCipher, note),
    notes: replacedIn(
      vault.notes,
      isItem,
      decryptEach(note, (entry) => decryptNote(entry, keys)),
    ),
    trashedCiphers: replacedIn(vault.trashedCiphers, isCipher, trashed),
    trashed: replacedIn(
      vault.trashed,
      isItem,
      decryptEach(trashed, (entry) => decryptTrashed(entry, keys)),
    ),
    archivedCiphers: replacedIn(vault.archivedCiphers, isCipher, archived),
    archived: replacedIn(
      vault.archived,
      isItem,
      decryptEach(archived, (entry) => decryptArchived(entry, keys)),
    ),
  }
}

/**
 * Each unlocked account's synced items: fetched from its server, kept encrypted on disk, and
 * decrypted once per stored version into memory, which a lock or sign-out clears.
 */
export class VaultCache {
  private readonly decrypted = new Map<string, Vault>()
  private readonly syncing = new Map<string, Promise<void>>()

  constructor(
    private readonly sessions: AccountSessions,
    private readonly loadCrypto: () => Promise<VaultCrypto>,
    /** Called after an account's stored items changed. */
    private readonly onSynced: () => void,
  ) {}

  forget(accountId: string): void {
    this.decrypted.delete(accountId)
  }

  /** Fetches the account's items; one sync runs per account at a time. */
  sync(accountId: string, revisionDate?: number | null): Promise<void> {
    let running = this.syncing.get(accountId)
    if (!running) {
      running = this.fetch(accountId, revisionDate).finally(() =>
        this.syncing.delete(accountId),
      )
      this.syncing.set(accountId, running)
    }
    return running
  }

  /**
   * Checks /accounts/revision-date before pulling the full /sync payload. Skips downloading when
   * the server's revision timestamp matches what is already stored; falls back to a full sync if
   * the endpoint is unsupported or returns no timestamp.
   */
  async refreshIfChanged(accountId: string): Promise<boolean> {
    const stored = await loadSyncState(accountId)
    if (!stored) {
      await this.sync(accountId)
      return true
    }
    const account = await this.sessions.account(accountId)
    const token = await this.sessions.accessToken(account)
    let revisionDate: number | null = null
    try {
      revisionDate = await apiOf(account).revisionDate(token)
    } catch {
      // Older or custom servers may not implement /accounts/revision-date; fall back to full sync.
      await this.sync(accountId)
      return true
    }
    if (revisionDate !== null && revisionDate === stored.revisionDate) {
      await markSynced(accountId, Date.now())
      return false
    }
    await this.sync(accountId, revisionDate)
    return true
  }

  private async fetch(
    accountId: string,
    knownRevisionDate?: number | null,
  ): Promise<void> {
    const accessEndsBefore = this.sessions.accessEndsOf(accountId)
    const account = await this.sessions.account(accountId)
    const api = apiOf(account)
    const accessToken = await this.sessions.accessToken(account)
    const data = await api.sync(accessToken)
    const revisionDate =
      knownRevisionDate !== undefined
        ? knownRevisionDate
        : await api.revisionDate(accessToken).catch(() => null)
    // An answer that arrives after a lock or sign-out is dropped. A sign-out after this check
    // still removes what is saved, since its removal is queued behind the save.
    if (this.sessions.accessEndsOf(accountId) !== accessEndsBefore)
      throw new VaultError("The account is locked", "locked")
    await saveSync(accountId, {
      syncedAt: Date.now(),
      revisionDate,
      data,
    })
    this.forget(accountId)
    this.onSynced()
  }

  /**
   * Brings the stored sync up to date after a change of one item, from what the server answered:
   * only that item is stored again and decrypted. Without an outcome, or with one that cannot be
   * applied, the account is synced instead.
   */
  async applyChange(
    accountId: string,
    outcome: ItemOutcome | null,
  ): Promise<void> {
    if (!outcome) return this.sync(accountId)
    // A sync under way may have fetched the items before the change; it is stored first.
    await this.syncing.get(accountId)?.catch(() => {})
    const accessEndsBefore = this.sessions.accessEndsOf(accountId)
    const updated = await updateSync(accountId, (data) =>
      applyOutcome(data, outcome, new Date()),
    )
    if (!updated) return this.sync(accountId)
    const cached = this.decrypted.get(accountId)
    const isCurrent =
      cached?.version === updated.previousVersion &&
      this.sessions.accessEndsOf(accountId) === accessEndsBefore
    if (cached && isCurrent) {
      this.decrypted.set(
        accountId,
        withItem(cached, updated.id, updated.cipher, updated.version),
      )
    } else {
      this.forget(accountId)
    }
    this.onSynced()
  }

  private refreshWhenOld(accountId: string, syncedAt: number): void {
    if (Date.now() - syncedAt > SYNC_MAX_AGE_MS)
      void this.refreshIfChanged(accountId).catch(() => {})
  }

  /**
   * The account's decrypted items: from memory while they belong to the last sync, else decrypted
   * from the stored sync, which is fetched first when there is none yet. Old data is refreshed in
   * the background. `passive` reads do not count as using the account.
   */
  async vault(accountId: string, passive = false): Promise<Vault> {
    const accessEndsBefore = this.sessions.accessEndsOf(accountId)
    const session = await this.sessions.unlockedSession(accountId)
    if (!passive) await touchAccount(accountId)
    const state = await loadSyncState(accountId)
    const cached = this.decrypted.get(accountId)
    if (cached && state && cached.version === state.version) {
      this.refreshWhenOld(accountId, state.syncedAt)
      return cached
    }
    let stored = await loadSync(accountId)
    if (!stored) {
      await this.sync(accountId)
      stored = await loadSync(accountId)
      if (!stored) throw new VaultError("No synced data", "bitwarden.noData")
    } else {
      this.refreshWhenOld(accountId, stored.syncedAt)
    }
    const keys = VaultKeys.fromProfile(
      await this.loadCrypto(),
      Uint8Array.fromBase64(session.userKey),
      valueAt(stored.data, "Profile"),
    )
    const ciphers = loginCiphers(stored.data)
    const noteCiphersOfVault = noteCiphers(stored.data)
    const trashedCiphersOfVault = trashedCiphers(stored.data)
    const archivedCiphersOfVault = archivedCiphers(stored.data)
    const vault: Vault = {
      version: stored.version,
      keys,
      groups: decryptGroups(stored.data, keys),
      equivalentDomains: decryptEquivalentDomains(stored.data),
      trashed: decryptEach(trashedCiphersOfVault, (cipher) =>
        decryptTrashed(cipher, keys),
      ),
      trashedCiphers: trashedCiphersOfVault,
      archived: decryptEach(archivedCiphersOfVault, (cipher) =>
        decryptArchived(cipher, keys),
      ),
      archivedCiphers: archivedCiphersOfVault,
      items: decryptEach(ciphers, (cipher) => decryptLogin(cipher, keys)),
      ciphers,
      notes: decryptEach(noteCiphersOfVault, (cipher) =>
        decryptNote(cipher, keys),
      ),
      noteCiphers: noteCiphersOfVault,
    }
    // A lock while decrypting must not leave the keys and items in memory.
    if (this.sessions.accessEndsOf(accountId) === accessEndsBefore)
      this.decrypted.set(accountId, vault)
    return vault
  }
}
