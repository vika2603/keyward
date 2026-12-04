/**
 * An in-memory stand-in for the part of IndexedDB the stored sync uses, since Node has none. It
 * is installed only where `indexedDB` is missing. Records outlive `fakeBrowser.reset()`, as the
 * extension's IndexedDB outlives a cleared storage.local; the stored sync then ignores them.
 */

type Handler = (() => void) | null

interface FakeRequest<T> {
  result: T | undefined
  error: DOMException | null
  onsuccess: Handler
  onerror: Handler
  onupgradeneeded: Handler
}

interface FakeTransaction {
  error: DOMException | null
  oncomplete: Handler
  onerror: Handler
  onabort: Handler
  objectStore(name: string): FakeObjectStore
}

interface FakeObjectStore {
  get(key: IDBValidKey): FakeRequest<unknown>
  put(value: unknown, key: IDBValidKey): FakeRequest<IDBValidKey>
  delete(key: IDBValidKey): FakeRequest<undefined>
}

type Records = Map<IDBValidKey, unknown>

function newRequest<T>(): FakeRequest<T> {
  return {
    result: undefined,
    error: null,
    onsuccess: null,
    onerror: null,
    onupgradeneeded: null,
  }
}

function fakeTransaction(records: Records): FakeTransaction {
  const transaction: FakeTransaction = {
    error: null,
    oncomplete: null,
    onerror: null,
    onabort: null,
    objectStore: () => store,
  }
  // Like IndexedDB, a request completes after the caller has set its handlers.
  const run = <T>(operation: () => T): FakeRequest<T> => {
    const request = newRequest<T>()
    queueMicrotask(() => {
      request.result = operation()
      request.onsuccess?.()
      transaction.oncomplete?.()
    })
    return request
  }
  const store: FakeObjectStore = {
    get: (key) => run(() => structuredClone(records.get(key))),
    put: (value, key) =>
      run(() => {
        records.set(key, structuredClone(value))
        return key
      }),
    delete: (key) =>
      run(() => {
        records.delete(key)
        return undefined
      }),
  }
  return transaction
}

function fakeDatabase(stores: Map<string, Records>) {
  return {
    onclose: null as Handler,
    createObjectStore(name: string): void {
      stores.set(name, new Map())
    },
    transaction(name: string): FakeTransaction {
      const records = stores.get(name)
      if (!records) throw new DOMException(`No store ${name}`, "NotFoundError")
      return fakeTransaction(records)
    },
  }
}

const databases = new Map<string, Map<string, Records>>()

const fakeIndexedDB = {
  open(name: string) {
    const request = newRequest<ReturnType<typeof fakeDatabase>>()
    queueMicrotask(() => {
      const existing = databases.get(name)
      const stores = existing ?? new Map<string, Records>()
      databases.set(name, stores)
      request.result = fakeDatabase(stores)
      if (!existing) request.onupgradeneeded?.()
      request.onsuccess?.()
    })
    return request
  },
}

if (!("indexedDB" in globalThis))
  Object.assign(globalThis, { indexedDB: fakeIndexedDB })
