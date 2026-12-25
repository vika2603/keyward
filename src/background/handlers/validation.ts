import type { GeneratorKind } from "@/lib/generator"
import { isRecord } from "@/lib/guards"
import type { PasskeyAssertion } from "@/lib/passkeys/passkey-assertion"
import type { CodeSecondStepMethod } from "@/lib/providers/bitwarden/auth"
import {
  type CustomEndpoints,
  normalizeServerAddress,
} from "@/lib/providers/bitwarden/server"
import {
  type CustomField,
  type EditableNote,
  type LoginEdit,
  type NewLoginDetails,
  VaultError,
  type Website,
} from "@/lib/providers/types"
import { MatchType } from "@/lib/settings"
import { normalizeSiteInput } from "@/lib/site"
import { RECORD_FIELDS, type VaultRecord } from "@/lib/vault-record"
import type { FieldKind } from "../api"
import {
  MAX_CUSTOM_FIELD_VALUE_LENGTH,
  MAX_CUSTOM_FIELDS,
  MAX_FOLDER_ID_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_PASSKEY_PART_LENGTH,
  MAX_PASSWORD_LENGTH,
  MAX_TEXT_LENGTH,
  MAX_TOTP_LENGTH,
  MAX_URL_LENGTH,
  MAX_WEBSITES,
} from "../limits"

function invalid(name: string): VaultError {
  return new VaultError(`Invalid ${name}`, "invalidInput")
}

export function requireText(
  value: unknown,
  name: string,
  maxLength = MAX_TEXT_LENGTH,
): string {
  if (typeof value !== "string" || value.length > maxLength) throw invalid(name)
  return value
}

export function requireBoolean(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw invalid(name)
  return value
}

export function requireFiniteNumber(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw invalid(name)
  return value
}

function requireRecord(value: unknown, name: string): Record<string, unknown> {
  if (!isRecord(value)) throw invalid(name)
  return value
}

/** A site the user typed, as a web address; null for text that is not one. */
export function siteInput(value: unknown): URL | null {
  return normalizeSiteInput(requireText(value, "site", MAX_URL_LENGTH))
}

/** A text a request may leave out; none given, or null, reads as null. */
export function optionalText(
  value: unknown,
  name: string,
  maxLength = MAX_TEXT_LENGTH,
): string | null {
  return value === undefined || value === null
    ? null
    : requireText(value, name, maxLength)
}

/** A folder to file an item in; none given, or null, is no folder. */
export function optionalFolderId(value: unknown): string | null {
  return optionalText(value, "folderId", MAX_FOLDER_ID_LENGTH)
}

/** Optional list of vault IDs for multi-vault prompt updates. */
export function optionalStringList(
  value: unknown,
  name: string,
  maxItems = 20,
): string[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value) || value.length > maxItems) throw invalid(name)
  return value.map((item) => requireText(item, name))
}

/** Conflict handling mode for cross-vault login transfer. */
export function transferConflict(value: unknown): "create" | "update" {
  if (value === "create" || value === "update") return value
  throw invalid("conflict")
}

/** Conflict handling mode for batch folder migration. */
export function batchConflict(value: unknown): "skip" | "update" | "create" {
  if (value === "skip" || value === "update" || value === "create") return value
  throw invalid("conflict")
}

/** Checks a self-hosted server's separate endpoints; none given leaves them to follow its address. */
export function customEndpointsOf(value: unknown): CustomEndpoints | undefined {
  if (value === undefined || value === null) return undefined
  const { api, identity } = requireRecord(value, "endpoints")
  const endpoints: CustomEndpoints = {}
  const checkedApi = normalizeServerAddress(requireText(api ?? "", "api"))
  const checkedIdentity = normalizeServerAddress(
    requireText(identity ?? "", "identity"),
  )
  if (checkedApi) endpoints.api = checkedApi
  if (checkedIdentity) endpoints.identity = checkedIdentity
  return checkedApi || checkedIdentity ? endpoints : undefined
}

const LOGIN_EDIT_TEXT_LIMITS = {
  name: MAX_TEXT_LENGTH,
  username: MAX_TEXT_LENGTH,
  password: MAX_PASSWORD_LENGTH,
  notes: MAX_NOTE_LENGTH,
  totp: MAX_TOTP_LENGTH,
} as const

/** The fields of an edit, checked; fields that are left out stay out. */
export function loginEdit(value: unknown): LoginEdit {
  const input = requireRecord(value, "change")
  const edit: LoginEdit = {}
  for (const [key, maxLength] of Object.entries(LOGIN_EDIT_TEXT_LIMITS) as [
    keyof typeof LOGIN_EDIT_TEXT_LIMITS,
    number,
  ][]) {
    if (input[key] !== undefined)
      edit[key] = requireText(input[key], key, maxLength)
  }
  if (input.uris !== undefined) {
    if (!Array.isArray(input.uris) || input.uris.length > MAX_WEBSITES)
      throw invalid("addresses")
    edit.uris = input.uris.map(websiteInput)
  }
  if (input.customFields !== undefined)
    edit.customFields = customFieldsInput(input.customFields)
  if (input.folderId !== undefined)
    edit.folderId = optionalFolderId(input.folderId)
  if (input.reprompt !== undefined)
    edit.reprompt = requireBoolean(input.reprompt, "reprompt")
  return edit
}

const MATCH_TYPES: readonly unknown[] = Object.values(MatchType)

function websiteInput(value: unknown): Website {
  const { uri, match } = requireRecord(value, "address")
  if (match !== null && !MATCH_TYPES.includes(match)) throw invalid("match")
  return {
    uri: requireText(uri, "uri", MAX_URL_LENGTH),
    match: match as Website["match"],
  }
}

function collectionIdsInput(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value) || value.length > MAX_CUSTOM_FIELDS)
    throw invalid("collections")
  return value.map((id) =>
    requireText(id, "collectionId", MAX_FOLDER_ID_LENGTH),
  )
}

/** Preserve omitted options when an older view sends a login or secure note. */
function itemOptions(input: Record<string, unknown>) {
  return {
    ...(input.reprompt !== undefined
      ? { reprompt: requireBoolean(input.reprompt, "reprompt") }
      : {}),
    ...(input.organizationId !== undefined
      ? { organizationId: optionalFolderId(input.organizationId) }
      : {}),
    ...(input.collectionIds !== undefined
      ? { collectionIds: collectionIdsInput(input.collectionIds) }
      : {}),
  }
}

function structuredInput(value: unknown): VaultRecord {
  const input = requireRecord(value, "record")
  const kind = input.kind
  if (kind !== "card" && kind !== "identity" && kind !== "sshKey")
    throw new VaultError("Unknown item type", "invalidInput")
  const raw = requireRecord(input.values, "values")
  const allowed: readonly string[] = RECORD_FIELDS[kind]
  if (Object.keys(raw).some((k) => !allowed.includes(k)))
    throw new VaultError("Unknown item field", "invalidInput")
  const values = Object.fromEntries(
    allowed.map((k) => [k, requireText(raw[k] ?? "", k, MAX_NOTE_LENGTH)]),
  )
  if (kind === "sshKey" && !values.privateKey?.trim())
    throw new VaultError("Missing private key", "invalidInput")
  return { kind, values }
}

export function noteInput(value: unknown): EditableNote {
  const input = requireRecord(value, "note")
  const name = requireText(input.name, "name").trim()
  if (!name) throw new VaultError("The note needs a name", "invalidInput")
  return {
    name,
    text: requireText(input.text, "text", MAX_NOTE_LENGTH),
    ...(input.record === undefined
      ? {}
      : { record: structuredInput(input.record) }),
    customFields: customFieldsInput(input.customFields),
    ...(input.folderId !== undefined
      ? { folderId: optionalFolderId(input.folderId) }
      : {}),
    ...itemOptions(input),
  }
}

/** The rest of a new login, checked; none given leaves the login to its site, username and password. */
export function newLoginDetailsInput(
  value: unknown,
): NewLoginDetails | undefined {
  if (value === undefined || value === null) return undefined
  const input = requireRecord(value, "login")
  return {
    name: requireText(input.name ?? "", "name"),
    notes: requireText(input.notes ?? "", "notes", MAX_NOTE_LENGTH),
    totp: requireText(input.totp ?? "", "totp", MAX_TOTP_LENGTH),
    customFields: customFieldsInput(input.customFields ?? []),
    folderId: optionalFolderId(input.folderId),
    ...itemOptions(input),
  }
}

function customFieldsInput(value: unknown): CustomField[] {
  if (!Array.isArray(value) || value.length > MAX_CUSTOM_FIELDS)
    throw invalid("custom fields")
  return value.map(customFieldInput)
}

function customFieldInput(value: unknown): CustomField {
  const field = requireRecord(value, "custom field")
  const name = requireText(field.name, "field name")
  switch (field.kind) {
    case "text":
    case "hidden":
      return {
        kind: field.kind,
        name,
        value: requireText(
          field.value,
          "field value",
          MAX_CUSTOM_FIELD_VALUE_LENGTH,
        ),
      }
    case "checkbox":
      return {
        kind: "checkbox",
        name,
        checked: requireBoolean(field.checked, "custom field"),
      }
    case "linked":
      if (field.linkedTo !== "username" && field.linkedTo !== "password")
        throw invalid("custom field")
      return { kind: "linked", name, linkedTo: field.linkedTo }
    default:
      throw invalid("custom field")
  }
}

export function generatorKind(value: unknown): GeneratorKind {
  if (value !== "password" && value !== "passphrase" && value !== "username")
    throw invalid("generator kind")
  return value
}

export function fieldKind(value: unknown): FieldKind {
  if (value !== "login" && value !== "code") throw invalid("field kind")
  return value
}

/** A security key's token comes from Keyward's own window of the web vault, never from a page. */
const CODE_SECOND_STEP_METHODS: readonly unknown[] = [
  "authenticator",
  "email",
  "recoveryCode",
  "newDevice",
] satisfies CodeSecondStepMethod[]

export function codeSecondStepMethod(value: unknown): CodeSecondStepMethod {
  if (!CODE_SECOND_STEP_METHODS.includes(value)) throw invalid("method")
  return value as CodeSecondStepMethod
}

/** The length of a passkey's PRF output, an HMAC-SHA-256 value. */
const PRF_OUTPUT_LENGTH = 32

/** A passkey's PRF output, sent in base64url; null when the browser returned none. */
export function prfOutputOf(value: unknown): Uint8Array<ArrayBuffer> | null {
  const encoded = optionalText(value, "prfOutput")
  if (encoded === null) return null
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = Uint8Array.fromBase64(encoded, { alphabet: "base64url" })
  } catch {
    throw invalid("prfOutput")
  }
  if (bytes.length !== PRF_OUTPUT_LENGTH) throw invalid("prfOutput")
  return bytes
}

/** An unlock passkey's answer: its credential ID and PRF output. */
export function passkeyUnlockAnswer(value: unknown): {
  credentialId: string
  prfOutput: Uint8Array<ArrayBuffer> | null
} {
  const answer = requireRecord(value, "passkey")
  return {
    credentialId: requireText(
      answer.credentialId,
      "credentialId",
      MAX_PASSKEY_PART_LENGTH,
    ),
    prfOutput: prfOutputOf(answer.prfOutput),
  }
}

/** A passkey assertion from a sign-in page, each part a bounded string. */
export function passkeyAssertion(value: unknown): PasskeyAssertion {
  const assertion = requireRecord(value, "assertion")
  const part = (name: string) =>
    requireText(assertion[name], name, MAX_PASSKEY_PART_LENGTH)
  return {
    id: part("id"),
    rawId: part("rawId"),
    authenticatorData: part("authenticatorData"),
    clientDataJSON: part("clientDataJSON"),
    signature: part("signature"),
    userHandle: optionalText(
      assertion.userHandle,
      "userHandle",
      MAX_PASSKEY_PART_LENGTH,
    ),
  }
}
