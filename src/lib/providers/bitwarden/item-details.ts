import { hostOfSavedUri, siteDomainOf } from "@/lib/site"
import type {
  Credential,
  CustomField,
  FillField,
  ItemGrouping,
  ItemLocation,
  LoginDetails,
  NoteDetails,
  VaultGroups,
} from "../types"
import { valueAt } from "./api"
import {
  attachmentNamesOf,
  decryptDetails,
  decryptFido2Credentials,
  decryptPassword,
  decryptRecord,
  type LoginItem,
  type NoteItem,
} from "./decrypt"
import { isEditable, refuseReprompt } from "./item-helpers"
import { passkeySummary } from "./passkeys"
import type { Vault } from "./vault-cache"

/** Resolve against the same vault snapshot as the detail, including for archived items. */
function itemLocation(
  groups: VaultGroups,
  grouping: ItemGrouping,
): ItemLocation | undefined {
  const { folderId, organizationId, collectionIds } = grouping
  if (!folderId && !organizationId) return undefined
  const folder = folderId
    ? groups.folders.find((entry) => entry.id === folderId)?.name
    : undefined
  const organization = organizationId
    ? groups.organizations.find((entry) => entry.id === organizationId)?.name
    : undefined
  const collections: ItemLocation["collections"] = []
  if (organizationId && collectionIds.length) {
    const assigned = new Set(collectionIds)
    for (const entry of groups.collections) {
      if (
        entry.organizationId === organizationId &&
        assigned.has(entry.id) &&
        entry.name
      )
        collections.push({ id: entry.id, name: entry.name })
    }
  }
  return {
    folder,
    folderId: folderId ?? undefined,
    organization,
    organizationId: organizationId ?? undefined,
    collections,
  }
}

/** Only disclose note contents after the provider has resolved any master password prompt. */
export function noteDetailsOf(
  vault: Pick<Vault, "keys" | "groups">,
  note: NoteItem,
  cipher: Record<string, unknown>,
): NoteDetails {
  const details = decryptDetails(cipher, vault.keys)
  const inactive =
    Boolean(valueAt(cipher, "DeletedDate")) ||
    Boolean(valueAt(cipher, "ArchivedDate"))
  const restricted =
    !!note.recordKind && valueAt(cipher, "ViewPassword") === false
  const withheld = note.reprompt || restricted
  return {
    record: withheld ? undefined : decryptRecord(cipher, vault.keys),
    name: note.name,
    location: itemLocation(vault.groups, note.grouping),
    text: withheld ? undefined : details.notes,
    attachments: withheld ? undefined : attachmentNamesOf(cipher, vault.keys),
    customFields: withheld ? undefined : details.customFields,
    withheld,
    ...(restricted ? { restricted } : {}),
    editable: isEditable(note, cipher),
    favorite: inactive ? undefined : note.favorite,
    created: details.created,
    modified: details.modified,
  }
}

export function loginDetailsOf(
  vault: Vault,
  item: LoginItem,
  cipher: Record<string, unknown>,
): LoginDetails {
  const details = decryptDetails(cipher, vault.keys)
  return {
    username: item.username,
    name: item.name,
    location: itemLocation(vault.groups, item.grouping),
    uris: item.uris.map(({ uri }) => uri).filter((uri) => uri !== ""),
    // Notes, fields and earlier passwords may hold secrets too, so a re-prompted item keeps them back.
    notes: item.reprompt ? undefined : details.notes || undefined,
    attachments: item.reprompt
      ? undefined
      : attachmentNamesOf(cipher, vault.keys),
    customFields: item.reprompt ? undefined : details.customFields,
    pastPasswordCount: item.reprompt ? undefined : details.pastPasswordCount,
    hasCode: item.hasTotp,
    secretsWithheld: item.reprompt,
    editable: isEditable(item, cipher),
    favorite: valueAt(cipher, "DeletedDate") ? undefined : item.favorite,
    created: details.created,
    modified: details.modified,
    passwordModified: details.passwordModified,
    hasPasskey: details.hasPasskey,
    passkeys: item.reprompt
      ? undefined
      : decryptFido2Credentials(cipher, vault.keys).map((credential) =>
          passkeySummary(credential, item),
        ),
  }
}

/** What a fill puts into the page for a custom field; a linked field takes its login value. */
function fillFieldOf(
  field: CustomField,
  login: { username: string; password: string },
): FillField {
  switch (field.kind) {
    case "checkbox":
      return { name: field.name, checked: field.checked }
    case "linked":
      return { name: field.name, text: login[field.linkedTo] }
    default:
      return { name: field.name, text: field.value }
  }
}

/** Build the page fill from an authorized login, with the saved site's transport warning. */
export function credentialOf(
  vault: Vault,
  item: LoginItem,
  cipher: Record<string, unknown>,
  page: URL | null,
): Credential {
  refuseReprompt(item)
  const { customFields } = decryptDetails(cipher, vault.keys)
  const password = decryptPassword(cipher, vault.keys)
  const login = { username: item.username, password }
  const hasHttpsUri =
    page !== null &&
    item.uris.some(({ uri }) => {
      const trimmed = uri.trim()
      if (!/^https:\/\//i.test(trimmed)) return false
      const savedHost = hostOfSavedUri(trimmed)
      return (
        savedHost !== null &&
        siteDomainOf(savedHost) === siteDomainOf(page.hostname)
      )
    })
  return {
    ...login,
    fields: customFields
      .filter((field) => field.name !== "")
      .map((field) => fillFieldOf(field, login)),
    ...(hasHttpsUri ? { hasHttpsUri: true } : {}),
  }
}
