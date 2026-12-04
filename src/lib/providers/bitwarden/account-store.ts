import { isOptionalString, isRecord } from "@/lib/guards"
import { serialQueue } from "@/lib/serial-queue"
import type { KdfConfig } from "./crypto"
import type { CustomEndpoints } from "./server"
import {
  holdPayload,
  loadPayload,
  removePayload,
  type SyncPayload,
  savePayload,
  storeHeldPayload,
} from "./sync-payloads"

/**
 * A signed-in account. Persisted in storage.local, which is not encrypted, so it holds nothing
 * usable without the master password: the user key and the refresh token are stored encrypted.
 */
export interface StoredAccount {
  id: string
  userId: string
  email: string
  /** Server address as entered; empty for bitwarden.com. */
  server: string
  /** Endpoints of a self-hosted server that do not follow from its address. */
  endpoints?: CustomEndpoints
  /** A name the user gave the account; empty or missing to show the email address. */
  name?: string
  kdf: KdfConfig
  salt: string
  wrappedUserKey: string
  /** The refresh token encrypted with the user key. */
  encryptedRefreshToken: string
}

/** The unlocked state of an account, kept in storage.session so it ends with the browser. */
export interface AccountSession {
  userKey: string
  accessToken: string
  accessTokenExpiresAt: number
  refreshToken: string
}

/**
 * The content script imports this module for this key, so the module defines no `wxt/storage`
 * items: defining one reads storage at once, in every frame the script runs in.
 */
export const ACCOUNTS_KEY = "bitwarden.accounts"
const DEVICE_KEY = "bitwarden.deviceId"
const sessionKey = (accountId: string) => `bitwarden.session.${accountId}`
/** Where earlier versions kept the synced data, and where a stored sync is still taken from. */
const legacySyncKey = (accountId: string) => `bitwarden.sync.${accountId}`
/** Which copy of the synced data is current and the server revision it holds; the data is in IndexedDB. */
const syncStateKey = (accountId: string) => `bitwarden.syncState.${accountId}`
/** When the account last synced, apart from the synced data, so it can be read without the data. */
const syncedAtKey = (accountId: string) => `bitwarden.syncedAt.${accountId}`
const activityKey = (accountId: string) => `bitwarden.activity.${accountId}`
/** Texts Keyward keeps for the account, each encrypted with its user key. */
const secretsKey = (accountId: string) => `bitwarden.secrets.${accountId}`

/** All accounts are one stored list; its changes run one at a time so none is lost. */
const accountsChange = serialQueue()

function changeAccounts(
  change: (accounts: StoredAccount[]) => StoredAccount[],
): Promise<void> {
  return accountsChange(async () => {
    const accounts = change(await loadAccounts())
    await browser.storage.local.set({ [ACCOUNTS_KEY]: accounts })
  })
}

export function accountIdOf(server: string, userId: string): string {
  return `${server || "official"}|${userId}`
}

function isKdfConfig(value: unknown): value is KdfConfig {
  const isOptionalNumber = (field: unknown) =>
    field === undefined || typeof field === "number"
  return (
    isRecord(value) &&
    typeof value.type === "number" &&
    typeof value.iterations === "number" &&
    isOptionalNumber(value.memory) &&
    isOptionalNumber(value.parallelism)
  )
}

function isOptionalEndpoints(
  value: unknown,
): value is CustomEndpoints | undefined {
  if (value === undefined) return true
  return (
    isRecord(value) &&
    isOptionalString(value.api) &&
    isOptionalString(value.identity)
  )
}

function isStoredAccount(value: unknown): value is StoredAccount {
  if (!isRecord(value)) return false
  const requiredTexts = [
    value.id,
    value.userId,
    value.email,
    value.server,
    value.salt,
    value.wrappedUserKey,
    value.encryptedRefreshToken,
  ]
  return (
    requiredTexts.every((text) => typeof text === "string") &&
    isKdfConfig(value.kdf) &&
    isOptionalString(value.name) &&
    isOptionalEndpoints(value.endpoints)
  )
}

/** The signed-in accounts; an entry this version cannot read, as one a later version changed, is left out. */
export async function loadAccounts(): Promise<StoredAccount[]> {
  const stored = (await browser.storage.local.get(ACCOUNTS_KEY))[ACCOUNTS_KEY]
  return Array.isArray(stored) ? stored.filter(isStoredAccount) : []
}

export function saveAccount(account: StoredAccount): Promise<void> {
  return changeAccounts((accounts) => [
    ...accounts.filter((stored) => stored.id !== account.id),
    account,
  ])
}

/** Changes a stored account in place; nothing happens when it was signed out meanwhile. */
export function updateAccount(
  accountId: string,
  change: (account: StoredAccount) => StoredAccount,
): Promise<void> {
  return changeAccounts((accounts) =>
    accounts.map((account) =>
      account.id === accountId ? change(account) : account,
    ),
  )
}

export async function removeAccount(accountId: string): Promise<void> {
  await changeAccounts((accounts) =>
    accounts.filter((account) => account.id !== accountId),
  )
  await Promise.all([
    browser.storage.session.remove([
      sessionKey(accountId),
      activityKey(accountId),
    ]),
    browser.storage.local.remove(secretsKey(accountId)),
    removeSync(accountId),
  ])
}

/** One of the account's encrypted texts, by name; null when it has none of that name. */
export async function loadSecret(
  accountId: string,
  name: string,
): Promise<string | null> {
  const key = secretsKey(accountId)
  const secrets = (await browser.storage.local.get(key))[key]
  const secret = isRecord(secrets) ? secrets[name] : undefined
  return typeof secret === "string" ? secret : null
}

const secretsChange = serialQueue()

export function saveSecret(
  accountId: string,
  name: string,
  encrypted: string,
): Promise<void> {
  return secretsChange(async () => {
    const key = secretsKey(accountId)
    const stored = (await browser.storage.local.get(key))[key]
    await browser.storage.local.set({
      [key]: { ...(isRecord(stored) ? stored : {}), [name]: encrypted },
    })
  })
}

function isAccountSession(value: unknown): value is AccountSession {
  return (
    isRecord(value) &&
    typeof value.userKey === "string" &&
    typeof value.accessToken === "string" &&
    typeof value.accessTokenExpiresAt === "number" &&
    typeof value.refreshToken === "string"
  )
}

export async function loadSession(
  accountId: string,
): Promise<AccountSession | null> {
  const key = sessionKey(accountId)
  const stored = (await browser.storage.session.get(key))[key]
  return isAccountSession(stored) ? stored : null
}

export async function saveSession(
  accountId: string,
  session: AccountSession,
): Promise<void> {
  await browser.storage.session.set({ [sessionKey(accountId)]: session })
}

export async function clearSession(accountId: string): Promise<void> {
  // Keeps the stored sync so unlocking offline still works; only the session key is cleared.
  await browser.storage.session.remove([sessionKey(accountId)])
}

export interface StoredSync {
  syncedAt: number
  /** Server's last /accounts/revision-date timestamp when known. */
  revisionDate?: number | null
  data: Record<string, unknown>
}

/** An account's stored sync without its data. */
export interface SyncState {
  /** Names the stored copy of the data; every write of the data changes it. */
  version: string
  /** When the server was last asked, which can be later than when the data was stored. */
  syncedAt: number
  revisionDate: number | null
}

export interface LoadedSync extends SyncState {
  data: Record<string, unknown>
}

function isLegacySync(value: unknown): value is StoredSync {
  return (
    isRecord(value) &&
    typeof value.syncedAt === "number" &&
    isRecord(value.data)
  )
}

function revisionDateOf(value: unknown): number | null {
  return typeof value === "number" ? value : null
}

/**
 * Reads and writes of the stored sync run one at a time, so a read never pairs the state of one
 * write with the data of another, and a sign-out's removal is not followed by a write.
 */
const syncChange = serialQueue()

/** A one-item change is written this long after the last one, so a run of changes writes once. */
const CHANGE_WRITE_DELAY_MS = 1000

/**
 * The state naming each account's changed data while its write is put off; sync-payloads holds
 * the data. Both are written together, the data first, so a stored state never names data that is
 * not stored. Losing both, as when the worker stops first, leaves the earlier sync, whose revision
 * makes the next check against the server download again.
 */
const pendingStates = new Map<
  string,
  Pick<SyncState, "version" | "revisionDate">
>()
const pendingWrites = new Map<string, ReturnType<typeof setTimeout>>()

function dropPending(accountId: string): void {
  clearTimeout(pendingWrites.get(accountId))
  pendingWrites.delete(accountId)
  pendingStates.delete(accountId)
}

async function writePending(accountId: string): Promise<void> {
  const state = pendingStates.get(accountId)
  if (!state) return
  await storeHeldPayload(accountId)
  await browser.storage.local.set({ [syncStateKey(accountId)]: state })
  dropPending(accountId)
}

function putOffWrite(
  accountId: string,
  payload: SyncPayload,
  revisionDate: number | null,
): void {
  holdPayload(accountId, payload)
  pendingStates.set(accountId, { version: payload.version, revisionDate })
  clearTimeout(pendingWrites.get(accountId))
  const write = () =>
    void syncChange(() => writePending(accountId)).catch(() => {})
  pendingWrites.set(accountId, setTimeout(write, CHANGE_WRITE_DELAY_MS))
}

async function writeSync(
  accountId: string,
  sync: StoredSync,
): Promise<SyncState> {
  dropPending(accountId)
  const version = crypto.randomUUID()
  const revisionDate = sync.revisionDate ?? null
  // The state goes last: until it names the new copy, readers keep to the old state.
  await savePayload(accountId, { version, data: sync.data })
  await browser.storage.local.set({
    [syncStateKey(accountId)]: { version, revisionDate },
    [syncedAtKey(accountId)]: sync.syncedAt,
  })
  return { version, syncedAt: sync.syncedAt, revisionDate }
}

/** The stored sync's state; a sync kept in storage.local is moved to IndexedDB first. */
async function readState(accountId: string): Promise<SyncState | null> {
  const stored = await browser.storage.local.get([
    legacySyncKey(accountId),
    syncStateKey(accountId),
    syncedAtKey(accountId),
  ])
  const legacy = stored[legacySyncKey(accountId)]
  const syncedAt = stored[syncedAtKey(accountId)]
  if (isLegacySync(legacy)) {
    const state = await writeSync(accountId, {
      ...legacy,
      syncedAt: typeof syncedAt === "number" ? syncedAt : legacy.syncedAt,
    })
    await browser.storage.local.remove(legacySyncKey(accountId))
    return state
  }
  const state = pendingStates.get(accountId) ?? stored[syncStateKey(accountId)]
  if (!isRecord(state) || typeof state.version !== "string") return null
  if (typeof syncedAt !== "number") return null
  return {
    version: state.version,
    syncedAt,
    revisionDate: revisionDateOf(state.revisionDate),
  }
}

/** The state of the account's stored sync, read without its data; null when there is none. */
export function loadSyncState(accountId: string): Promise<SyncState | null> {
  return syncChange(() => readState(accountId))
}

/**
 * The last encrypted sync response, kept for offline unlock and filling. Null when there is none,
 * or when its data is gone or belongs to an older state, as after storage.local was cleared.
 */
export function loadSync(accountId: string): Promise<LoadedSync | null> {
  return syncChange(async () => {
    const state = await readState(accountId)
    if (!state) return null
    const payload = await loadPayload(accountId)
    if (payload?.version !== state.version) return null
    return { ...state, data: payload.data }
  })
}

export function saveSync(
  accountId: string,
  sync: StoredSync,
): Promise<SyncState> {
  return syncChange(() => writeSync(accountId, sync))
}

/**
 * Changes the stored sync's data without a sync: its sync time and server revision stay, so the
 * next check against the server still fetches whatever else changed there. `change` returns null
 * when it cannot apply, and so does this when there is no stored sync. The result tells the
 * version changed from and the one written. The changed data is read from memory at once and
 * written a moment after the last change, unless a sync or a removal comes first.
 */
export function updateSync<Changed extends { data: Record<string, unknown> }>(
  accountId: string,
  change: (data: Record<string, unknown>) => Changed | null,
): Promise<(Changed & { previousVersion: string; version: string }) | null> {
  return syncChange(async () => {
    const state = await readState(accountId)
    if (!state) return null
    const payload = await loadPayload(accountId)
    if (payload?.version !== state.version) return null
    const changed = change(payload.data)
    if (!changed) return null
    const version = crypto.randomUUID()
    putOffWrite(accountId, { version, data: changed.data }, state.revisionDate)
    return { ...changed, previousVersion: state.version, version }
  })
}

/** Notes that the server was asked and had nothing new, leaving the stored data as it is. */
export function markSynced(accountId: string, syncedAt: number): Promise<void> {
  return syncChange(() =>
    browser.storage.local.set({ [syncedAtKey(accountId)]: syncedAt }),
  )
}

function removeSync(accountId: string): Promise<void> {
  return syncChange(async () => {
    dropPending(accountId)
    await browser.storage.local.remove([
      legacySyncKey(accountId),
      syncStateKey(accountId),
      syncedAtKey(accountId),
    ])
    await removePayload(accountId)
  })
}

export async function loadSyncedAt(accountId: string): Promise<number | null> {
  const key = syncedAtKey(accountId)
  const syncedAt = (await browser.storage.local.get(key))[key]
  return typeof syncedAt === "number" ? syncedAt : null
}

/** Notes that the account was just used, for locking accounts that sit idle. */
export async function touchAccount(accountId: string): Promise<void> {
  await browser.storage.session.set({ [activityKey(accountId)]: Date.now() })
}

/** When each account was last used; an account not used in this browser session is missing. */
export async function lastActivity(
  accountIds: readonly string[],
): Promise<Record<string, number>> {
  const stored = await browser.storage.session.get(accountIds.map(activityKey))
  return Object.fromEntries(
    accountIds.flatMap((accountId) => {
      const at = stored[activityKey(accountId)]
      return typeof at === "number" ? [[accountId, at]] : []
    }),
  )
}

/** A random device ID, created once; the server lists signed-in devices by it. */
export async function deviceIdentifier(): Promise<string> {
  const stored = (await browser.storage.local.get(DEVICE_KEY))[DEVICE_KEY]
  if (typeof stored === "string") return stored
  const id = crypto.randomUUID()
  await browser.storage.local.set({ [DEVICE_KEY]: id })
  return id
}
