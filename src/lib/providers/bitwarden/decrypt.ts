import { isRecord } from "@/lib/guards"
import type { StoredPasskey } from "@/lib/passkeys/types"
import type * as Model from "@/lib/providers/types"
import { isMatchType, type MatchType } from "@/lib/setting-values"
import { hostOfSavedUri } from "@/lib/site"
import {
  RECORD_FIELDS,
  type RecordKind,
  recordKindOf,
  type VaultRecord,
} from "@/lib/vault-record"
import { VaultError } from "../types"
import { listOf, objectAt, valueAt } from "./api"
import {
  CIPHER_TYPE_LOGIN,
  CIPHER_TYPE_SECURE_NOTE,
  FIELD_BOOLEAN,
  FIELD_HIDDEN,
  FIELD_LINKED,
  FIELD_TEXT,
  LINKED_PASSWORD,
  LINKED_USERNAME,
  REPROMPT_PASSWORD,
} from "./cipher-types"
import type { VaultKeys } from "./keys"

interface ListedItem {
  id: string
  grouping: Model.ItemGrouping
  favorite: boolean
  name: string
  /** Re-prompted items never contribute notes or custom fields to search. */
  reprompt: boolean
  searchNotes?: string
  searchFields?: string
}

export interface LoginItem extends ListedItem {
  username: string
  uris: { uri: string; match: MatchType | null }[]
  /** Only the presence of the authenticator key is needed for matching. */
  hasTotp: boolean
}

export interface NoteItem extends ListedItem {
  recordKind?: RecordKind
}

interface ItemDetails {
  notes: string
  customFields: Model.CustomField[]
  pastPasswordCount: number
  created?: number
  modified?: number
  passwordModified?: number
  /** Whether the login keeps a passkey besides its password. */
  hasPasskey: boolean
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== ""
}

function timeOf(value: unknown): number | undefined {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN
  return Number.isNaN(time) ? undefined : time
}

type Cipher = Record<string, unknown>

/** A deleted item belongs only to the trash, even when both dates are present. */
function inactiveList(cipher: Cipher) {
  if (valueAt(cipher, "DeletedDate")) return "trashedCiphers"
  if (valueAt(cipher, "ArchivedDate")) return "archivedCiphers"
  return undefined
}

function cipherList(cipher: Cipher) {
  const type = valueAt(cipher, "Type")
  if (type !== CIPHER_TYPE_LOGIN && !isNonLogin(type)) return
  return (
    inactiveList(cipher) ??
    (type === CIPHER_TYPE_LOGIN ? "ciphers" : "noteCiphers")
  )
}

/** A passive page match needs only active logins. Avoid building the other lists. */
export function loginCiphers(sync: unknown): Cipher[] {
  return listOf(valueAt(sync, "Ciphers")).filter(
    (cipher): cipher is Cipher =>
      isRecord(cipher) &&
      valueAt(cipher, "Type") === CIPHER_TYPE_LOGIN &&
      !inactiveList(cipher),
  )
}

/** Classify each item once for a full sync or a single-item cache update. */
export function partitionCiphers(entries: readonly unknown[]) {
  const lists: Record<NonNullable<ReturnType<typeof cipherList>>, Cipher[]> = {
    ciphers: [],
    noteCiphers: [],
    trashedCiphers: [],
    archivedCiphers: [],
  }
  for (const cipher of entries) {
    if (!isRecord(cipher)) continue
    const list = cipherList(cipher)
    if (list) lists[list].push(cipher)
  }
  return lists
}

function groupingOf(cipher: Cipher): Model.ItemGrouping {
  const organizationId = valueAt(cipher, "OrganizationId")
  const folderId = valueAt(cipher, "FolderId")
  return {
    organizationId: isNonEmptyString(organizationId) ? organizationId : null,
    folderId: isNonEmptyString(folderId) ? folderId : null,
    ...(valueAt(cipher, "Reprompt") === REPROMPT_PASSWORD ||
    valueAt(cipher, "Edit") === false ||
    valueAt(cipher, "ViewPassword") === false
      ? { collectionReadOnly: true }
      : {}),
    collectionIds: listOf(valueAt(cipher, "CollectionIds")).filter(
      isNonEmptyString,
    ),
  }
}

/** Non-secret notes and custom field names/values for in-memory search; omitted on reprompt items. */
function searchFieldsOf(
  cipher: Cipher,
  keys: VaultKeys,
  key: Uint8Array,
  reprompt: boolean,
) {
  if (reprompt) return {}
  const parts: string[] = []
  const notes = keys.decrypt(valueAt(cipher, "Notes"), key)
  for (const raw of listOf(valueAt(cipher, "Fields"))) {
    try {
      const field = decryptCustomField(raw, keys, key)
      if (!field) continue
      if (field.name) parts.push(field.name)
      if (field.kind === "text" && field.value) parts.push(field.value)
    } catch {
      // Skip unreadable custom field.
    }
  }
  return { searchNotes: notes, searchFields: parts.join("\n") }
}

/** Preserve even an unreadable attachment in the count so a transfer cannot discard it. */
export function attachmentNamesOf(cipher: Cipher, keys: VaultKeys) {
  const files = listOf(valueAt(cipher, "Attachments"))
  if (!files.length) return undefined
  const key = keys.forCipher(cipher)
  return files.map((file) => {
    try {
      return keys.decrypt(valueAt(file, "FileName"), key)
    } catch {
      return ""
    }
  })
}

/** A login's saved addresses, which is all matching a page needs. */
export function decryptLoginUris(
  cipher: Cipher,
  keys: VaultKeys,
  key = keys.forCipher(cipher),
): LoginItem["uris"] {
  const login = objectAt(cipher, "Login")
  return listOf(valueAt(login, "Uris")).map((savedUri) => {
    const match = valueAt(savedUri, "Match")
    return {
      uri: keys.decrypt(valueAt(savedUri, "Uri"), key),
      match: isMatchType(match) ? match : null,
    }
  })
}

function listedItem(
  cipher: Cipher,
  keys: VaultKeys,
  key: Uint8Array,
  restricted = false,
): ListedItem {
  const reprompt = valueAt(cipher, "Reprompt") === REPROMPT_PASSWORD
  return {
    id: String(valueAt(cipher, "Id")),
    grouping: groupingOf(cipher),
    favorite: valueAt(cipher, "Favorite") === true,
    name: keys.decrypt(valueAt(cipher, "Name"), key),
    reprompt,
    ...searchFieldsOf(cipher, keys, key, reprompt || restricted),
  }
}

/** Decrypts what lists and matching need. The password stays encrypted until it is asked for. */
export function decryptLogin(cipher: Cipher, keys: VaultKeys): LoginItem {
  const key = keys.forCipher(cipher)
  const login = objectAt(cipher, "Login")
  return {
    ...listedItem(cipher, keys, key),
    username: keys.decrypt(valueAt(login, "Username"), key),
    uris: decryptLoginUris(cipher, keys, key),
    hasTotp: isNonEmptyString(valueAt(login, "Totp")),
  }
}

export function isNonLogin(type: unknown) {
  return type === CIPHER_TYPE_SECURE_NOTE || recordKindOf(type) !== undefined
}

export function decryptRecord(
  cipher: Cipher,
  keys: VaultKeys,
): VaultRecord | undefined {
  const kind = recordKindOf(valueAt(cipher, "Type"))
  if (!kind) return
  const key = keys.forCipher(cipher)
  const data = objectAt(cipher, kind)
  if (!data || Array.isArray(data))
    throw new VaultError("Missing item data", "bitwarden.noData")
  return {
    kind,
    values: Object.fromEntries(
      RECORD_FIELDS[kind].map((field) => [
        field,
        keys.decrypt(valueAt(data, field), key),
      ]),
    ),
  }
}

export function decryptNote(cipher: Cipher, keys: VaultKeys): NoteItem {
  const recordKind = recordKindOf(valueAt(cipher, "Type"))
  const restricted = !!recordKind && valueAt(cipher, "ViewPassword") === false
  return {
    ...listedItem(cipher, keys, keys.forCipher(cipher), restricted),
    ...(recordKind && { recordKind }),
  }
}

/** The host of the login's first saved address that has one. */
export function firstHostOf(login: LoginItem): string | undefined {
  for (const { uri } of login.uris) {
    const host = hostOfSavedUri(uri)
    if (host !== null) return host
  }
  return undefined
}

/** Shared summary fields for an inactive (trashed or archived) login or note. */
function decryptInactiveBase(
  cipher: Cipher,
  keys: VaultKeys,
): Model.InactiveItem {
  const common = {
    id: String(valueAt(cipher, "Id")),
    editable: valueAt(cipher, "Edit") !== false,
    grouping: groupingOf(cipher),
  }
  if (isNonLogin(valueAt(cipher, "Type")))
    return {
      ...common,
      kind: "note",
      recordKind: recordKindOf(valueAt(cipher, "Type")),
      name: decryptNote(cipher, keys).name,
    }
  const login = decryptLogin(cipher, keys)
  return {
    ...common,
    kind: "login",
    name: login.name,
    username: login.username,
    host: firstHostOf(login),
  }
}

/** A trashed login or note as the trash lists it; its secrets stay encrypted. */
export function decryptTrashed(
  cipher: Cipher,
  keys: VaultKeys,
): Model.TrashedItem {
  return {
    ...decryptInactiveBase(cipher, keys),
    deletedAt: timeOf(valueAt(cipher, "DeletedDate")),
  }
}

/** An archived login or note as the archive lists it; its secrets stay encrypted. */
export function decryptArchived(
  cipher: Cipher,
  keys: VaultKeys,
): Model.ArchivedItem {
  return {
    ...decryptInactiveBase(cipher, keys),
    archivedAt: timeOf(valueAt(cipher, "ArchivedDate")),
  }
}

/**
 * The organizations, folders and collections of a sync, with their names decrypted. Those whose
 * key or name cannot be read are left out, as their items are.
 */
export function decryptGroups(
  sync: unknown,
  keys: VaultKeys,
): Model.VaultGroups {
  const organizations = listOf(
    valueAt(valueAt(sync, "Profile"), "Organizations"),
  ).flatMap((organization) => {
    const id = valueAt(organization, "Id")
    const name = valueAt(organization, "Name")
    return isNonEmptyString(id) &&
      typeof name === "string" &&
      keys.forOrganization(id)
      ? [{ id, name }]
      : []
  })
  const folders = listOf(valueAt(sync, "Folders")).flatMap((folder) => {
    const id = valueAt(folder, "Id")
    if (!isNonEmptyString(id)) return []
    try {
      return [{ id, name: keys.decrypt(valueAt(folder, "Name"), keys.userKey) }]
    } catch {
      return []
    }
  })
  const collections = listOf(valueAt(sync, "Collections")).flatMap(
    (collection) => {
      const id = valueAt(collection, "Id")
      const organizationId = valueAt(collection, "OrganizationId")
      if (!isNonEmptyString(id) || !isNonEmptyString(organizationId)) return []
      const key = keys.forOrganization(organizationId)
      if (!key) return []
      try {
        const name = keys.decrypt(valueAt(collection, "Name"), key)
        const readOnly = valueAt(collection, "ReadOnly") === true
        return [{ id, organizationId, name, ...(readOnly ? { readOnly } : {}) }]
      } catch {
        return []
      }
    },
  )
  return { organizations, folders, collections }
}

/** Extracts custom and non-excluded global equivalent domain groups from a Bitwarden /sync payload. */
export function decryptEquivalentDomains(sync: unknown): string[][] {
  const domains = objectAt(sync, "Domains")
  if (!domains) return []
  const groups: string[][] = []
  const pushGroup = (raw: unknown) => {
    const entries = listOf(raw)
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
    if (entries.length >= 2) groups.push(entries)
  }
  for (const custom of listOf(valueAt(domains, "EquivalentDomains")))
    pushGroup(custom)
  for (const global of listOf(valueAt(domains, "GlobalEquivalentDomains"))) {
    if (valueAt(global, "Excluded") === true) continue
    pushGroup(valueAt(global, "Domains"))
  }
  return groups
}

/** A saved custom field, or null for one of a kind this code does not read. */
export function decryptCustomField(
  field: unknown,
  keys: VaultKeys,
  key: Uint8Array,
): Model.CustomField | null {
  const name = keys.decrypt(valueAt(field, "Name"), key)
  const value = () => keys.decrypt(valueAt(field, "Value"), key)
  switch (valueAt(field, "Type")) {
    case FIELD_TEXT:
      return { kind: "text", name, value: value() }
    case FIELD_HIDDEN:
      return { kind: "hidden", name, value: value() }
    case FIELD_BOOLEAN:
      return { kind: "checkbox", name, checked: value() === "true" }
    case FIELD_LINKED: {
      const linkedId = valueAt(field, "LinkedId")
      if (linkedId === LINKED_USERNAME)
        return { kind: "linked", name, linkedTo: "username" }
      if (linkedId === LINKED_PASSWORD)
        return { kind: "linked", name, linkedTo: "password" }
      return null
    }
    default:
      return null
  }
}

/** The parts of an item that only its detail view shows. */
export function decryptDetails(cipher: Cipher, keys: VaultKeys): ItemDetails {
  const key = keys.forCipher(cipher)
  const login = objectAt(cipher, "Login")
  const customFields = listOf(valueAt(cipher, "Fields"))
    .map((field) => decryptCustomField(field, keys, key))
    .filter((field) => field !== null)
  return {
    notes: keys.decrypt(valueAt(cipher, "Notes"), key),
    customFields,
    pastPasswordCount: listOf(valueAt(cipher, "PasswordHistory")).length,
    created: timeOf(valueAt(cipher, "CreationDate")),
    modified: timeOf(valueAt(cipher, "RevisionDate")),
    passwordModified: timeOf(valueAt(login, "PasswordRevisionDate")),
    hasPasskey: listOf(valueAt(login, "Fido2Credentials")).length > 0,
  }
}

/** The item's earlier passwords, newest first, as Bitwarden's apps keep them. */
export function decryptPasswordHistory(
  cipher: Cipher,
  keys: VaultKeys,
): Model.PastPassword[] {
  const key = keys.forCipher(cipher)
  const history = listOf(valueAt(cipher, "PasswordHistory")).map((entry) => ({
    password: keys.decrypt(valueAt(entry, "Password"), key),
    replaced: timeOf(valueAt(entry, "LastUsedDate")),
  }))
  const newestFirst = (first: Model.PastPassword, second: Model.PastPassword) =>
    (second.replaced ?? 0) - (first.replaced ?? 0)
  return history.sort(newestFirst)
}

/** The item's authenticator key: an `otpauth://` URI, a `steam://` key or a base32 secret. */
export function decryptTotp(cipher: Cipher, keys: VaultKeys): string {
  return keys.decrypt(
    valueAt(objectAt(cipher, "Login"), "Totp"),
    keys.forCipher(cipher),
  )
}

export function decryptPassword(cipher: Cipher, keys: VaultKeys): string {
  return keys.decrypt(
    valueAt(objectAt(cipher, "Login"), "Password"),
    keys.forCipher(cipher),
  )
}

/** Decrypts a Bitwarden cipher's `Login.Fido2Credentials` list into usable passkey records. */
export function decryptFido2Credentials(
  cipher: Cipher,
  keys: VaultKeys,
): StoredPasskey[] {
  const login = objectAt(cipher, "Login")
  const rawList = listOf(valueAt(login, "Fido2Credentials"))
  if (!rawList.length) return []
  const key = keys.forCipher(cipher)
  const readField = (entry: unknown, name: string): string => {
    const raw = valueAt(entry, name)
    if (typeof raw !== "string" || !raw) return ""
    try {
      return keys.decrypt(raw, key)
    } catch {
      return ""
    }
  }
  const result: StoredPasskey[] = []
  for (const entry of rawList) {
    const credentialId = readField(entry, "CredentialId")
    const keyValue = readField(entry, "KeyValue")
    const rpId = readField(entry, "RpId")
    if (!credentialId || !keyValue || !rpId) continue
    const creationRaw = valueAt(entry, "CreationDate")
    const discoverableRaw = readField(entry, "Discoverable")
    result.push({
      credentialId,
      keyType: readField(entry, "KeyType") || "public-key",
      keyAlgorithm: readField(entry, "KeyAlgorithm") || "ECDSA",
      keyCurve: readField(entry, "KeyCurve") || "P-256",
      keyValue,
      rpId,
      rpName: readField(entry, "RpName") || rpId,
      userHandle: readField(entry, "UserHandle"),
      userName: readField(entry, "UserName"),
      userDisplayName: readField(entry, "UserDisplayName"),
      counter: readField(entry, "Counter") || "0",
      discoverable: discoverableRaw === "false" ? "false" : "true",
      creationDate:
        typeof creationRaw === "string" && creationRaw
          ? creationRaw
          : new Date().toISOString(),
    })
  }
  return result
}
