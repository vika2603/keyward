/**
 * The accounts' encrypted sync responses, kept in the extension's IndexedDB rather than in
 * storage.local. A storage.local write reaches every storage.onChanged listener with its old and
 * new value, the content script in every frame included, which for a large vault is megabytes per
 * sync; IndexedDB announces nothing. Content scripts use the page's IndexedDB, so they cannot read
 * this one.
 *
 * When the database fails, as when the profile's IndexedDB cannot be opened, a response whose write
 * failed is held in memory until a later write reaches the database or the worker stops, and a
 * failed read finds no response, so the account syncs afresh. Every request tries the database
 * again, so a passing fault keeps no later sync out of it.
 */

import { isRecord } from "@/lib/guards"

const DATABASE_NAME = "keyward"
const DATABASE_VERSION = 1
const STORE_NAME = "bitwardenSyncs"

/** One account's synced data; `version` names this copy and changes with every write. */
export interface SyncPayload {
  version: string
  data: Record<string, unknown>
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

/**
 * Payloads newer than the database's record: ones whose write is put off, and ones whose write
 * failed.
 */
const unstored = new Map<string, SyncPayload>()

export async function loadPayload(
  accountId: string,
): Promise<SyncPayload | null> {
  const held = unstored.get(accountId)
  if (held) return held
  try {
    const stored = await inTransaction("readonly", (store) =>
      store.get(accountId),
    )
    return isSyncPayload(stored) ? stored : null
  } catch {
    return null
  }
}

export async function savePayload(
  accountId: string,
  payload: SyncPayload,
): Promise<void> {
  try {
    await inTransaction("readwrite", (store) => store.put(payload, accountId))
    unstored.delete(accountId)
  } catch {
    unstored.set(accountId, payload)
  }
}

/** Keeps a payload in memory, read before the database's record, until `storeHeldPayload`. */
export function holdPayload(accountId: string, payload: SyncPayload): void {
  unstored.set(accountId, payload)
}

/** Writes the payload held for the account, if there is one, to the database. */
export async function storeHeldPayload(accountId: string): Promise<void> {
  const held = unstored.get(accountId)
  if (held) await savePayload(accountId, held)
}

/**
 * Removes the payload from memory and from the database. A record the database keeps is never
 * read, since the state naming it is removed first, and the account's next sync replaces it.
 */
export async function removePayload(accountId: string): Promise<void> {
  unstored.delete(accountId)
  await inTransaction("readwrite", (store) => store.delete(accountId)).catch(
    () => {},
  )
}
