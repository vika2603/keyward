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
    /** Called after an account synced. */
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
