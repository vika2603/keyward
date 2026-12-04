/**
 * The accounts' encrypted sync responses, kept in the extension's IndexedDB rather than in
 * storage.local. A storage.local write reaches every storage.onChanged listener with its old and
 * new value, the content script in every frame included, which for a large vault is megabytes per
 * sync; IndexedDB announces nothing. Content scripts use the page's IndexedDB, so they cannot read
 * this one.
 *
 * Once the database fails, as when the profile's IndexedDB cannot be opened, the responses are
 * kept in memory until the worker stops. Unlocked accounts then work from a fresh sync, which the
 * stored state asks for whenever its data is missing.
 */

const DATABASE_NAME = "keyward"
const DATABASE_VERSION = 1
const STORE_NAME = "bitwardenSyncs"

/** One account's synced data; `version` names this copy and changes with every write. */
export interface SyncPayload {
  version: string
  data: Record<string, unknown>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isSyncPayload(value: unknown): value is SyncPayload {
  return (
    isRecord(value) && typeof value.version === "string" && isRecord(value.data)
  )
}

let opened: Promise<IDBDatabase> | null = null

function openDatabase(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME)
    }
    request.onsuccess = () => {
      const database = request.result
      // The browser closes the connection when the extension's site data is cleared.
      database.onclose = () => {
        opened = null
      }
      resolve(database)
    }
    request.onerror = () => reject(request.error)
  }).catch((error: unknown) => {
    opened = null
    throw error
  })
  return opened
}

/** Runs one request in a transaction of its own; settles once the transaction has. */
async function inTransaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openDatabase()
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode)
    const request = operation(transaction.objectStore(STORE_NAME))
    transaction.oncomplete = () => resolve(request.result)
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error)
  })
}

/** The payloads held in memory since the database failed; null while it works. */
let inMemory: Map<string, SyncPayload> | null = null

/** Runs `inDatabase` while the database works; from its first failure on, `fromMemory`. */
async function withPayloads<T>(
  inDatabase: () => Promise<T>,
  fromMemory: (payloads: Map<string, SyncPayload>) => T,
): Promise<T> {
  if (!inMemory) {
    try {
      return await inDatabase()
    } catch {
      inMemory = new Map()
    }
  }
  return fromMemory(inMemory)
}

export function loadPayload(accountId: string): Promise<SyncPayload | null> {
  return withPayloads(
    async () => {
      const stored = await inTransaction("readonly", (store) =>
        store.get(accountId),
      )
      return isSyncPayload(stored) ? stored : null
    },
    (payloads) => payloads.get(accountId) ?? null,
  )
}

export function savePayload(
  accountId: string,
  payload: SyncPayload,
): Promise<void> {
  return withPayloads(
    async () => {
      await inTransaction("readwrite", (store) => store.put(payload, accountId))
    },
    (payloads) => {
      payloads.set(accountId, payload)
    },
  )
}

/**
 * Removes the payload from memory and from the database. A record the database keeps is never
 * read, since the state naming it is removed first, and the account's next sync replaces it.
 */
export async function removePayload(accountId: string): Promise<void> {
  inMemory?.delete(accountId)
  await inTransaction("readwrite", (store) => store.delete(accountId)).catch(
    () => {},
  )
}
