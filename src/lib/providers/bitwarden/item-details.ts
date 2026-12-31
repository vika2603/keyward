import { hostOfSavedUri, siteDomainOf } from "@/lib/site"
import type * as Model from "../types"
import { valueAt } from "./api"
import * as decrypt from "./decrypt"
import { isEditable, refuseReprompt } from "./item-helpers"
import { passkeySummary } from "./passkeys"
import type { Vault } from "./vault-cache"

/** Resolve against the same vault snapshot as the detail, including for archived items. */
function itemLocation(
  groups: Model.VaultGroups,
  grouping: Model.ItemGrouping,
): Model.ItemLocation | undefined {
  const { folderId, organizationId, collectionIds } = grouping
  if (!folderId && !organizationId) return undefined
  const folder = folderId
    ? groups.folders.find((entry) => entry.id === folderId)?.name
    : undefined
  const organization = organizationId
    ? groups.organizations.find((entry) => entry.id === organizationId)?.name
    : undefined
  const collections: Model.ItemLocation["collections"] = []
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

function itemMetadata(
  vault: Pick<Vault, "keys" | "groups">,
  item: decrypt.LoginItem | decrypt.NoteItem,
  cipher: Record<string, unknown>,
  withheld: boolean,
) {
  const details = decrypt.decryptDetails(cipher, vault.keys)
  const common = {
    name: item.name,
    location: itemLocation(vault.groups, item.grouping),
    attachments: withheld
      ? undefined
      : decrypt.attachmentNamesOf(cipher, vault.keys),
    customFields: withheld ? undefined : details.customFields,
    editable: isEditable(item, cipher),
    created: details.created,
    modified: details.modified,
  }
  return { details, common }
}

/** Only disclose note contents after the provider has resolved any master password prompt. */
export function noteDetailsOf(
  vault: Pick<Vault, "keys" | "groups">,
  note: decrypt.NoteItem,
  cipher: Record<string, unknown>,
): Model.NoteDetails {
  const inactive =
    Boolean(valueAt(cipher, "DeletedDate")) ||
    Boolean(valueAt(cipher, "ArchivedDate"))
  const restricted =
    !!note.recordKind && valueAt(cipher, "ViewPassword") === false
  const withheld = note.reprompt || restricted
  const { details, common } = itemMetadata(vault, note, cipher, withheld)
  return {
    ...common,
    record: withheld ? undefined : decrypt.decryptRecord(cipher, vault.keys),
    text: withheld ? undefined : details.notes,
    withheld,
    ...(restricted ? { restricted } : {}),
    favorite: inactive ? undefined : note.favorite,
  }
}

export function loginDetailsOf(
  vault: Vault,
  item: decrypt.LoginItem,
  cipher: Record<string, unknown>,
): Model.LoginDetails {
  const { details, common } = itemMetadata(vault, item, cipher, item.reprompt)
  return {
    ...common,
    username: item.username,
    uris: item.uris.map(({ uri }) => uri).filter((uri) => uri !== ""),
    // Notes, fields and earlier passwords may hold secrets too, so a re-prompted item keeps them back.
    notes: item.reprompt ? undefined : details.notes || undefined,
    pastPasswordCount: item.reprompt ? undefined : details.pastPasswordCount,
    hasCode: item.hasTotp,
    secretsWithheld: item.reprompt,
    favorite: valueAt(cipher, "DeletedDate") ? undefined : item.favorite,
    passwordModified: details.passwordModified,
    hasPasskey: details.hasPasskey,
    passkeys: item.reprompt
      ? undefined
      : decrypt
          .decryptFido2Credentials(cipher, vault.keys)
          .map((credential) => passkeySummary(credential, item)),
  }
}

/** What a fill puts into the page for a custom field; a linked field takes its login value. */
function fillFieldOf(
  field: Model.CustomField,
  login: { username: string; password: string },
): Model.FillField {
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
  item: decrypt.LoginItem,
  cipher: Record<string, unknown>,
  page: URL | null,
): Model.Credential {
  refuseReprompt(item)
  const { customFields } = decrypt.decryptDetails(cipher, vault.keys)
  const password = decrypt.decryptPassword(cipher, vault.keys)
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
