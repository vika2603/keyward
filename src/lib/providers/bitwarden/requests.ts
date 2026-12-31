import type { StoredPasskey } from "@/lib/passkeys/types"
import * as Model from "@/lib/providers/types"
import {
  RECORD_FIELDS,
  RECORD_TYPES,
  recordKindOf,
  type VaultRecord,
} from "@/lib/vault-record"
import { listOf, objectAt, valueAt } from "./api"
import * as Cipher from "./cipher-types"
import { decryptCustomField } from "./decrypt"
import type { VaultKeys } from "./keys"

interface NewLoginFields extends Partial<Model.NewLoginDetails> {
  name: string
  username: string
  password: string
  uri: string
}

/** Omitted fields survive an edit. Explicit empty values clear them. */
export interface ItemChange extends Model.LoginEdit {
  record?: VaultRecord
  fido2Credentials?: StoredPasskey[]
}

/** Encrypts a passkey into Bitwarden's `fido2Credentials` wire format. */
export function encryptFido2Credential(
  passkey: StoredPasskey,
  keys: VaultKeys,
  key: Uint8Array,
): Record<string, unknown> {
  return {
    credentialId: keys.encrypt(passkey.credentialId, key),
    keyType: keys.encrypt(passkey.keyType, key),
    keyAlgorithm: keys.encrypt(passkey.keyAlgorithm, key),
    keyCurve: keys.encrypt(passkey.keyCurve, key),
    keyValue: keys.encrypt(passkey.keyValue, key),
    rpId: keys.encrypt(passkey.rpId, key),
    rpName: keys.encrypt(passkey.rpName, key),
    userHandle: keys.encrypt(passkey.userHandle, key),
    userName: keys.encrypt(passkey.userName, key),
    userDisplayName: keys.encrypt(passkey.userDisplayName, key),
    counter: keys.encrypt(passkey.counter, key),
    discoverable: keys.encrypt(passkey.discoverable, key),
    creationDate: passkey.creationDate,
  }
}

/** A custom field as the server stores it, encrypted with the item key. */
function encryptCustomField(
  field: Model.CustomField,
  keys: VaultKeys,
  key: Uint8Array,
): Record<string, unknown> {
  const name = keys.encrypt(field.name, key)
  if (field.kind === "linked") {
    return {
      type: Cipher.FIELD_LINKED,
      name,
      value: null,
      linkedId:
        field.linkedTo === "username"
          ? Cipher.LINKED_USERNAME
          : Cipher.LINKED_PASSWORD,
    }
  }
  const types = {
    text: Cipher.FIELD_TEXT,
    hidden: Cipher.FIELD_HIDDEN,
    checkbox: Cipher.FIELD_BOOLEAN,
  }
  const value = field.kind === "checkbox" ? String(field.checked) : field.value
  return {
    type: types[field.kind],
    name,
    value: keys.encrypt(value, key),
    linkedId: null,
  }
}

function keyForOwner(
  keys: VaultKeys,
  organizationId: string | null | undefined,
): Uint8Array {
  if (!organizationId) return keys.userKey
  const orgKey = keys.forOrganization(organizationId)
  if (!orgKey)
    throw new Model.VaultError(
      `Missing key for organization ${organizationId}`,
      "bitwarden.noData",
    )
  return orgKey
}

function newItem(
  item: NewLoginFields | Model.EditableNote,
  text: string,
  fields: Model.CustomField[],
  keys: VaultKeys,
  userId: string,
) {
  const organizationId = item.organizationId ?? null
  const key = keyForOwner(keys, organizationId)
  const common = {
    encryptedFor: userId,
    folderId: item.folderId ?? null,
    organizationId,
    name: keys.encrypt(item.name, key),
    notes: keys.encrypt(text, key),
    favorite: false,
    reprompt: item.reprompt ? Cipher.REPROMPT_PASSWORD : Cipher.REPROMPT_NONE,
    key: null,
    fields: fields.map((field) => encryptCustomField(field, keys, key)),
  }
  return { key, common }
}

export function newLoginRequest(
  login: NewLoginFields,
  keys: VaultKeys,
  userId: string,
): Record<string, unknown> {
  const { key, common } = newItem(
    login,
    login.notes ?? "",
    login.customFields ?? [],
    keys,
    userId,
  )
  const single = login.uri ? [{ uri: login.uri, match: null }] : []
  const sites = login.uris === undefined ? single : login.uris
  const credentials = login.fido2Credentials
  return {
    type: Cipher.CIPHER_TYPE_LOGIN,
    ...common,
    login: {
      username: keys.encrypt(login.username, key),
      password: keys.encrypt(login.password, key),
      uris: sites
        .filter((site) => site.uri !== "")
        .map(({ uri, match }) => ({ uri: keys.encrypt(uri, key), match })),
      totp: keys.encrypt(login.totp ?? "", key),
      ...(credentials?.length && {
        fido2Credentials: credentials.map((credential) =>
          encryptFido2Credential(credential, keys, key),
        ),
      }),
    },
  }
}

function secureNote(cipher?: Record<string, unknown>) {
  const type =
    valueAt(objectAt(cipher, "SecureNote"), "Type") ??
    Cipher.SECURE_NOTE_TYPE_GENERIC
  return { type: Cipher.CIPHER_TYPE_SECURE_NOTE, secureNote: { type } }
}

export function newNoteRequest(
  note: Model.EditableNote,
  keys: VaultKeys,
  userId: string,
): Record<string, unknown> {
  const { key, common } = newItem(
    note,
    note.text,
    note.customFields,
    keys,
    userId,
  )
  const { record } = note
  if (!record) return { ...secureNote(), ...common }
  return {
    type: RECORD_TYPES[record.kind],
    ...common,
    [record.kind]: Object.fromEntries(
      RECORD_FIELDS[record.kind].map((field) => [
        field,
        keys.encrypt(record.values[field] ?? "", key),
      ]),
    ),
  }
}

/** A saved custom field, as stored and as read; null for a field of a kind this code does not read. */
interface SavedField {
  stored: unknown
  read: Model.CustomField | null
}

function savedFieldRequest(field: unknown): Record<string, unknown> {
  return {
    type: valueAt(field, "Type"),
    name: valueAt(field, "Name"),
    value: valueAt(field, "Value"),
    linkedId: valueAt(field, "LinkedId") ?? null,
  }
}

/**
 * The item's custom fields for a request. A field this code cannot read is kept as saved, so an
 * edit never drops it.
 */
function customFieldsRequest(
  saved: SavedField[],
  next: Model.CustomField[] | undefined,
  keys: VaultKeys,
  key: Uint8Array,
): Record<string, unknown>[] {
  if (next === undefined)
    return saved.map(({ stored }) => savedFieldRequest(stored))
  return [
    ...next.map((field) => encryptCustomField(field, keys, key)),
    ...saved
      .filter(({ read }) => read === null)
      .map(({ stored }) => savedFieldRequest(stored)),
  ]
}

/**
 * Hidden fields whose value the change replaces or removes. Bitwarden's apps keep their old values in
 * the password history as "name: value", so a secret never goes away unnoticed.
 */
function replacedHiddenValues(
  saved: SavedField[],
  next: Model.CustomField[] | undefined,
): string[] {
  if (next === undefined) return []
  return saved.flatMap(({ read: field }) => {
    if (field?.kind !== "hidden" || !field.name || !field.value) return []
    const stillThere = next.some(
      (candidate) =>
        candidate.kind === "hidden" &&
        candidate.name === field.name &&
        candidate.value === field.value,
    )
    return stillThere ? [] : [`${field.name}: ${field.value}`]
  })
}

/**
 * The item's password history for a request: the replaced password and hidden values first, then
 * the saved entries, as many as Bitwarden's apps keep. The entries stay encrypted.
 */
function passwordHistoryRequest(
  cipher: Record<string, unknown>,
  replacedValues: string[],
  now: string,
): Record<string, unknown>[] | null {
  const kept = listOf(valueAt(cipher, "PasswordHistory")).map((entry) => ({
    password: valueAt(entry, "Password"),
    lastUsedDate: valueAt(entry, "LastUsedDate"),
  }))
  const replaced = replacedValues.map((password) => ({
    password,
    lastUsedDate: now,
  }))
  const history = replaced.length
    ? [...replaced, ...kept].slice(0, Cipher.MAX_PASSWORD_HISTORY)
    : kept
  return history.length ? history : null
}

/**
 * The SHA-256 of an address in base64. Bitwarden's apps drop an address of an item with its own key
 * unless the item carries this checksum, encrypted, next to it.
 */
async function uriHash(uri: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(uri),
  )
  return new Uint8Array(digest).toBase64()
}

/**
 * The item's addresses for a request: kept ones as they were saved, with the match chosen now, and
 * new ones encrypted with checksums.
 */
async function urisRequest(
  saved: unknown,
  next: Model.Website[] | undefined,
  keys: VaultKeys,
  key: Uint8Array,
): Promise<Record<string, unknown>[]> {
  const current = listOf(saved).map((savedUri) => ({
    uri: valueAt(savedUri, "Uri") ?? null,
    match: valueAt(savedUri, "Match") ?? null,
    uriChecksum: valueAt(savedUri, "UriChecksum") ?? null,
  }))
  if (next === undefined) return current
  const byText = new Map(
    current.map((savedUri) => [keys.decrypt(savedUri.uri, key), savedUri]),
  )
  return Promise.all(
    next
      .filter((website) => website.uri !== "")
      .map(async ({ uri, match }) => {
        const kept = byText.get(uri)
        return kept
          ? { ...kept, match }
          : {
              uri: keys.encrypt(uri, key),
              match,
              uriChecksum: keys.encrypt(await uriHash(uri), key),
            }
      }),
  )
}

/** The field's new value encrypted, or the saved one when the change leaves it out. */
function changedField(
  value: string | undefined,
  saved: unknown,
  keys: VaultKeys,
  key: Uint8Array,
): unknown {
  return value === undefined ? (saved ?? null) : keys.encrypt(value, key)
}

/** The login part of an update request: what the change sets, encrypted, and the rest as saved. */
async function loginUpdate(
  login: Record<string, unknown> | undefined,
  change: ItemChange,
  keys: VaultKeys,
  key: Uint8Array,
  now: string,
): Promise<Record<string, unknown>> {
  const passwordRevisionDate =
    change.password === undefined
      ? (valueAt(login, "PasswordRevisionDate") ?? null)
      : now
  const fido2Credentials =
    change.fido2Credentials === undefined
      ? (valueAt(login, "Fido2Credentials") ?? null)
      : change.fido2Credentials.map((credential) =>
          encryptFido2Credential(credential, keys, key),
        )
  const changed = (name: "Username" | "Password" | "Totp", value?: string) =>
    changedField(value, valueAt(login, name), keys, key)
  return {
    username: changed("Username", change.username),
    password: changed("Password", change.password),
    passwordRevisionDate,
    totp: changed("Totp", change.totp),
    autofillOnPageLoad: valueAt(login, "AutofillOnPageLoad") ?? null,
    fido2Credentials,
    uris: await urisRequest(valueAt(login, "Uris"), change.uris, keys, key),
  }
}

/**
 * The request body that updates a login or a secure note. The server replaces the whole item, so
 * the other encrypted fields are sent back unchanged; a replaced password moves to the history.
 */
export async function itemUpdateRequest(
  cipher: Record<string, unknown>,
  change: ItemChange,
  keys: VaultKeys,
  userId: string,
): Promise<Record<string, unknown>> {
  const key = keys.forCipher(cipher)
  const login = objectAt(cipher, "Login")
  const changed = (value: string | undefined, saved: unknown) =>
    changedField(value, saved, keys, key)
  const now = new Date().toISOString()
  const savedFields = listOf(valueAt(cipher, "Fields")).map((stored) => ({
    stored,
    read: decryptCustomField(stored, keys, key),
  }))
  const oldPassword = valueAt(login, "Password")
  const replacedPassword =
    change.password !== undefined &&
    typeof oldPassword === "string" &&
    oldPassword
      ? [oldPassword]
      : []
  const replacedFields = replacedHiddenValues(
    savedFields,
    change.customFields,
  ).flatMap((text) => keys.encrypt(text, key) ?? [])
  let reprompt = valueAt(cipher, "Reprompt") ?? Cipher.REPROMPT_NONE
  if (change.reprompt !== undefined)
    reprompt = change.reprompt ? Cipher.REPROMPT_PASSWORD : Cipher.REPROMPT_NONE
  const common = {
    encryptedFor: userId,
    folderId:
      change.folderId !== undefined
        ? change.folderId
        : (valueAt(cipher, "FolderId") ?? null),
    organizationId: valueAt(cipher, "OrganizationId") ?? null,
    name: changed(change.name, valueAt(cipher, "Name")),
    notes: changed(change.notes, valueAt(cipher, "Notes")),
    favorite: valueAt(cipher, "Favorite") ?? false,
    reprompt,
    key: valueAt(cipher, "Key") ?? null,
    lastKnownRevisionDate: valueAt(cipher, "RevisionDate") ?? null,
    fields: customFieldsRequest(savedFields, change.customFields, keys, key),
    passwordHistory: passwordHistoryRequest(
      cipher,
      [...replacedPassword, ...replacedFields],
      now,
    ),
  }
  const kind = recordKindOf(valueAt(cipher, "Type"))
  if (kind) {
    const saved = objectAt(cipher, kind)
    if (!saved || (change.record && change.record.kind !== kind))
      throw new Model.VaultError("Invalid item", "invalidInput")
    const data = { ...saved }
    if (change.record) {
      for (const field of RECORD_FIELDS[kind]) {
        const old = Object.keys(data).find(
          (k) => k.toLowerCase() === field.toLowerCase(),
        )
        if (old) delete data[old]
        data[field] = keys.encrypt(change.record.values[field] ?? "", key)
      }
    }
    return { type: RECORD_TYPES[kind], ...common, [kind]: data }
  }
  if (valueAt(cipher, "Type") === Cipher.CIPHER_TYPE_SECURE_NOTE) {
    return { ...secureNote(cipher), ...common }
  }
  return {
    type: Cipher.CIPHER_TYPE_LOGIN,
    ...common,
    login: await loginUpdate(login, change, keys, key, now),
  }
}

/**
 * Builds a create-cipher request cloning an existing login or note, stripping passkeys and
 * password history and keeping the same owner key.
 */
export function cloneCipherRequest(
  cipher: Record<string, unknown>,
  keys: VaultKeys,
  userId: string,
  cloneName: string,
): Record<string, unknown> {
  const organizationId = valueAt(cipher, "OrganizationId")
  const ownerOrgId =
    typeof organizationId === "string" && organizationId ? organizationId : null
  const sourceKey = keys.forCipher(cipher)
  const targetKey = keyForOwner(keys, ownerOrgId)
  const reencrypt = (raw: unknown): string | null => {
    const plain = keys.decrypt(raw, sourceKey)
    return keys.encrypt(plain, targetKey)
  }
  const fields = listOf(valueAt(cipher, "Fields"))
    .map((field) => decryptCustomField(field, keys, sourceKey))
    .filter((field) => field !== null)
    .map((field) => encryptCustomField(field, keys, targetKey))

  const common = {
    encryptedFor: userId,
    folderId: valueAt(cipher, "FolderId") ?? null,
    organizationId: ownerOrgId,
    name: keys.encrypt(cloneName, targetKey),
    notes: reencrypt(valueAt(cipher, "Notes")),
    favorite: false,
    reprompt: valueAt(cipher, "Reprompt") ?? Cipher.REPROMPT_NONE,
    key: null,
    fields,
  }

  const kind = recordKindOf(valueAt(cipher, "Type"))
  if (kind) {
    const saved = objectAt(cipher, kind)
    if (!saved || valueAt(cipher, "ViewPassword") === false)
      throw new Model.VaultError("Cannot clone item", "notEditable")
    return {
      type: RECORD_TYPES[kind],
      ...common,
      [kind]: Object.fromEntries(
        RECORD_FIELDS[kind].map((field) => [
          field,
          reencrypt(valueAt(saved, field)),
        ]),
      ),
    }
  }
  if (valueAt(cipher, "Type") === Cipher.CIPHER_TYPE_SECURE_NOTE) {
    return { ...secureNote(cipher), ...common }
  }
  const login = objectAt(cipher, "Login")
  return {
    type: Cipher.CIPHER_TYPE_LOGIN,
    ...common,
    login: {
      username: reencrypt(valueAt(login, "Username")),
      password: reencrypt(valueAt(login, "Password")),
      totp: reencrypt(valueAt(login, "Totp")),
      uris: listOf(valueAt(login, "Uris")).map((entry) => ({
        uri: reencrypt(valueAt(entry, "Uri")),
        match: valueAt(entry, "Match") ?? null,
      })),
    },
  }
}
