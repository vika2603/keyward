import { diagnostics } from "@/lib/diagnostics"
import { traceStep } from "@/lib/trace-method"
import { keepWorkerRunning } from "@/lib/worker-lifetime"
import {
  type ArchivedItem,
  type ListOptions,
  type TrashedItem,
  VaultError,
  type VaultGroups,
} from "../types"
import { type AccountSessions, apiOf } from "./account-session"
import {
  type LoadedSync,
  loadSync,
  loadSyncState,
  markSynced,
  saveSync,
  touchAccount,
  updateSync,
} from "./account-store"
import { NetworkError, valueAt } from "./api"
import type { VaultCrypto } from "./crypto"
import {
  archivedCiphers,
  decryptArchived,
  decryptEquivalentDomains,
  decryptGroups,
  decryptLogin,
  decryptLoginUris,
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

/** A stored sync about to be decrypted, with the keys for it. */
interface EncryptedVault {
  stored: LoadedSync
  keys: VaultKeys
  check: () => void
}

type Opened = { cached: Vault; check: () => void } | EncryptedVault

type SavedAddress = LoginItem["uris"][number]

/** Find the saved address that matched, so a page can show its host beside the login. */
export type UriMatcherFactory = (
  equivalentDomains: string[][],
) => (uris: LoginItem["uris"]) => SavedAddress | undefined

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
  private readonly failedSyncs = new Map<string, VaultError["code"]>()

  private readonly syncing = new Map<string, Promise<void>>()
  private readonly decrypting = new Map<
    string,
    { version: string; vault: Promise<Vault> }
  >()
  /** How many one-item changes each account stored, so a sync can tell one landed during it. */
  private readonly itemChanges = new Map<string, number>()
  /** The stored version a passive read of each account last left encrypted. */
  private readonly passiveReadVersions = new Map<string, string>()

  constructor(
    private readonly sessions: AccountSessions,
    private readonly loadCrypto: () => Promise<VaultCrypto>,
    /** Called when stored items or sync status change. */
    private readonly onChanged: () => void,
  ) {}

  syncError(accountId: string) {
    return this.failedSyncs.get(accountId)
  }

  forget(accountId: string): void {
    this.decrypted.delete(accountId)
    this.passiveReadVersions.delete(accountId)
  }

  /**
   * Fetches the account's items; one sync runs per account at a time. It often goes on after the
   * request that started it was answered, so it keeps the worker running itself.
   */
  sync(
    accountId: string,
    revisionDate?: number | null,
    parentId?: number,
  ): Promise<void> {
    let running = this.syncing.get(accountId)
    if (running !== undefined && diagnostics.enabled)
      diagnostics.log("sync.joined", { parentId })
    if (!running) {
      // Joining an existing sync must not change which request started its HTTP work.
      const access = this.sessions.accessEndsOf(accountId)
      running = keepWorkerRunning(this.fetch(accountId, revisionDate, parentId))
        .catch((error: unknown) => {
          const code = error instanceof VaultError ? error.code : "internal"
          if (
            this.sessions.accessEndsOf(accountId) === access &&
            this.failedSyncs.get(accountId) !== code
          ) {
            this.failedSyncs.set(accountId, code)
            this.onChanged()
          }
          throw error
        })
        .finally(() => this.syncing.delete(accountId))
      this.syncing.set(accountId, running)
    }
    return running
  }

  /**
   * Checks /accounts/revision-date before pulling the full /sync payload. Skips downloading when
   * the server's revision timestamp matches what is already stored; falls back to a full sync if
   * the endpoint is unsupported or returns no timestamp.
   */
  @traceStep("sync.refreshIfChanged", {
    parent: 1,
    result: (refreshed: boolean) => ({ refreshed }),
  })
  async refreshIfChanged(
    accountId: string,
    parentId?: number,
  ): Promise<boolean> {
    const stored = await loadSyncState(accountId)
    if (!stored) {
      await this.sync(accountId, undefined, parentId)
      return true
    }
    const account = await this.sessions.account(accountId)
    const token = await this.sessions.accessToken(account, parentId)
    let revisionDate: number | null = null
    try {
      revisionDate = await apiOf(account).revisionDate(token, parentId)
    } catch (error) {
      // A server that cannot be reached would not answer a full sync either.
      if (error instanceof NetworkError) throw error
      diagnostics.log("sync.fallback", { parentId })
      // Older or custom servers may not implement /accounts/revision-date, and they answer it
      // with many different errors; fall back to full sync.
      await this.sync(accountId, undefined, parentId)
      return true
    }
    if (revisionDate !== null && revisionDate === stored.revisionDate) {
      diagnostics.log("sync.unchanged", { parentId })
      await markSynced(accountId, Date.now())
      if (this.failedSyncs.delete(accountId)) this.onChanged()
      return false
    }
    await this.sync(accountId, revisionDate, parentId)
    return true
  }

  private itemChangesOf(accountId: string): number {
    return this.itemChanges.get(accountId) ?? 0
  }

  @traceStep("sync.fetch", { parent: 2 })
  private async fetch(
    accountId: string,
    knownRevisionDate?: number | null,
    parentId?: number,
  ): Promise<void> {
    const accessEndsBefore = this.sessions.accessEndsOf(accountId)
    const itemChangesBefore = this.itemChangesOf(accountId)
    const account = await this.sessions.account(accountId)
    const api = apiOf(account)
    const accessToken = await this.sessions.accessToken(account, parentId)
    const data = await api.sync(accessToken, parentId)
    const revisionDate =
      knownRevisionDate !== undefined
        ? knownRevisionDate
        : await api.revisionDate(accessToken, parentId).catch(() => null)
    // An answer that arrives after a lock or sign-out is dropped. A sign-out after this check
    // still removes what is saved, since its removal is queued behind the save.
    if (this.sessions.accessEndsOf(accountId) !== accessEndsBefore)
      throw new VaultError("The account is locked", "locked")
    // A one-item change stored during the download may be missing from it, and saving it would
    // bring the item's old version back, so the download starts over. No wait may come between
    // this check and the save joining the queue of stored-sync writes.
    if (this.itemChangesOf(accountId) !== itemChangesBefore) {
      diagnostics.log("sync.retry", { parentId })
      return this.fetch(accountId, undefined, parentId)
    }
    await saveSync(accountId, {
      syncedAt: Date.now(),
      revisionDate,
      data,
    })
    this.forget(accountId)
    this.failedSyncs.delete(accountId)
    this.onChanged()
  }

  /**
   * Brings the stored sync up to date after a change of one item, from what the server answered:
   * only that item is stored again and decrypted. Without an outcome, or with one that cannot be
   * applied, the account is synced instead. A sync under way is not waited for; it downloads again
   * rather than store items that may predate the change.
   */
  @traceStep("sync.applyChange", { parent: 2 })
  async applyChange(
    accountId: string,
    outcome: ItemOutcome | null,
    parentId?: number,
  ): Promise<void> {
    if (!outcome) {
      // A download started before a folder write may still contain the old tree.
      const earlier = this.syncing.get(accountId)
      if (earlier !== undefined) await earlier.catch(() => {})
      return this.sync(accountId, undefined, parentId)
    }
    const accessEndsBefore = this.sessions.accessEndsOf(accountId)
    this.itemChanges.set(accountId, this.itemChangesOf(accountId) + 1)
    const updated = await updateSync(accountId, (data) =>
      applyOutcome(data, outcome, new Date()),
    )
    if (!updated) return this.sync(accountId, undefined, parentId)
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
    this.onChanged()
  }

  private refreshWhenOld(
    accountId: string,
    syncedAt: number,
    parentId?: number,
  ): void {
    if (Date.now() - syncedAt > SYNC_MAX_AGE_MS)
      void this.refreshIfChanged(accountId, parentId).catch(() => {
        diagnostics.log("sync.failed", { parentId })
      })
  }

  /**
   * Where reading an account starts: its decrypted vault while that belongs to the stored sync,
   * else the stored sync and its keys, after fetching it when there is none yet. Old data is
   * refreshed in the background. `passive` reads do not count as using the account.
   */
  @traceStep("cache.open", {
    parent: 2,
    result: (opened: Opened) => ({ cacheHit: "cached" in opened }),
  })
  private async open(
    accountId: string,
    passive: boolean,
    parentId?: number,
  ): Promise<Opened> {
    const check = this.sessions.accessCheck(accountId)
    const session = await this.sessions.unlockedSession(accountId)
    if (!passive) await touchAccount(accountId)
    const state = await loadSyncState(accountId)
    const cached = this.decrypted.get(accountId)
    if (cached && state && cached.version === state.version) {
      this.refreshWhenOld(accountId, state.syncedAt, parentId)
      return { cached, check }
    }
    let stored = await loadSync(accountId)
    if (!stored) {
      await this.sync(accountId, undefined, parentId)
      stored = await loadSync(accountId)
      if (!stored) throw new VaultError("No synced data", "bitwarden.noData")
    } else {
      this.refreshWhenOld(accountId, stored.syncedAt, parentId)
    }
    const keys = VaultKeys.fromProfile(
      await this.loadCrypto(),
      Uint8Array.fromBase64(session.userKey),
      valueAt(stored.data, "Profile"),
    )
    return { stored, keys, check }
  }

  /** The account's decrypted items, decrypted from the stored sync when memory has none current. */
  async vault(
    accountId: string,
    passive = false,
    parentId?: number,
  ): Promise<Vault> {
    const opened = await this.open(accountId, passive, parentId)
    opened.check()
    return "cached" in opened
      ? opened.cached
      : this.decryptStored(accountId, opened)
  }

  /**
   * The account's listed logins whose saved addresses `matcherFor` accepts; it is given the
   * vault's equivalent domains. With no current vault in memory, as in a worker that just
   * started, only addresses are decrypted until a login matches, and the whole vault is decrypted
   * once the answer is out. A `passive` read, as the toolbar's, comes without the user asking for
   * the account, so the first one of a stored version leaves the vault encrypted; a second one
   * decrypts it, since a worker kept busy by page loads would otherwise read and decrypt every
   * address at each load. Partly decrypted logins never enter the cache.
   */
  async matchingLogins(
    accountId: string,
    passive: boolean,
    matcherFor: UriMatcherFactory,
    trace?: ListOptions["trace"],
  ): Promise<{ item: LoginItem; address: SavedAddress }[]> {
    const opened = await this.open(accountId, passive, trace?.id)
    opened.check()
    if ("cached" in opened) {
      if (trace) {
        trace.result.cacheHit = true
        trace.result.candidates = opened.cached.items.length
        trace.detail?.log("match.cache", {
          candidates: opened.cached.items.length,
        })
        const omitted =
          opened.cached.ciphers.length - opened.cached.items.length
        if (omitted > 0) trace.result.cachedUnreadable = omitted
      }
      const findMatch = matcherFor(opened.cached.equivalentDomains)
      return opened.cached.items.flatMap((item) => {
        const address = findMatch(item.uris)
        return address ? [{ item, address }] : []
      })
    }
    const { stored, keys } = opened
    const findMatch = matcherFor(decryptEquivalentDomains(stored.data))
    const ciphers = loginCiphers(stored.data)
    if (trace) {
      trace.result.cacheHit = false
      trace.result.candidates = ciphers.length
      trace.detail?.log("match.snapshot", { candidates: ciphers.length })
      trace.result.unreadable = 0
    }
    const matched = ciphers.flatMap((cipher) => {
      try {
        const address = findMatch(decryptLoginUris(cipher, keys))
        return address ? [{ item: decryptLogin(cipher, keys), address }] : []
      } catch {
        if (trace) trace.result.unreadable = Number(trace.result.unreadable) + 1
        return []
      }
    })
    const isFirstPassiveRead =
      passive && this.passiveReadVersions.get(accountId) !== stored.version
    if (isFirstPassiveRead) {
      this.passiveReadVersions.set(accountId, stored.version)
    } else {
      // A timer rather than a promise, so the answer is sent before the vault is decrypted.
      setTimeout(() => {
        void this.decryptStored(accountId, opened).catch(() => {})
      })
    }
    return matched
  }

  /** Decrypts a stored sync once, however many requests ask for it meanwhile. */
  private decryptStored(
    accountId: string,
    opened: EncryptedVault,
  ): Promise<Vault> {
    const cached = this.decrypted.get(accountId)
    if (cached?.version === opened.stored.version)
      return Promise.resolve(cached)
    const running = this.decrypting.get(accountId)
    if (running?.version === opened.stored.version) return running.vault
    const vault = this.decryptAll(accountId, opened).finally(() => {
      if (this.decrypting.get(accountId)?.vault === vault)
        this.decrypting.delete(accountId)
    })
    this.decrypting.set(accountId, { version: opened.stored.version, vault })
    return vault
  }

  private async decryptAll(
    accountId: string,
    { stored, keys, check }: EncryptedVault,
  ): Promise<Vault> {
    // A delayed decryption may have been scheduled before the account locked.
    check()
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
    this.decrypted.set(accountId, vault)
    return vault
  }
}
