import lunr from "lunr"
import { hostOfSavedUri } from "@/lib/site"
import type { SearchResults } from "../types"
import { valueAt } from "./api"
import { REPROMPT_PASSWORD } from "./cipher-types"
import { attachmentNamesOf, type LoginItem, type NoteItem } from "./decrypt"
import { noteSummaryOf, searchSummaryOf } from "./item-helpers"
import type { Vault } from "./vault-cache"

// Vault snapshots are replaced on sync and writes. An index must never survive its snapshot on disk.
const indexes = new WeakMap<Vault, lunr.Index>()

function attachmentNames(vault: Vault) {
  const names = new Map<string, string>()
  for (const cipher of [...vault.ciphers, ...vault.noteCiphers]) {
    if (valueAt(cipher, "Reprompt") === REPROMPT_PASSWORD) continue
    try {
      const files = attachmentNamesOf(cipher, vault.keys)
      if (files) names.set(String(valueAt(cipher, "Id")), files.join(" "))
    } catch {
      // An unreadable attachment should not hide the rest of its item.
    }
  }
  return names
}

function build(vault: Vault) {
  const index = new lunr.Builder()
  const folders = new Map(
    vault.groups.folders.map((folder) => [folder.id, folder.name]),
  )
  const files = attachmentNames(vault)
  for (const field of [
    "shortid",
    "organizationid",
    "name",
    "subtitle",
    "notes",
    "fields",
    "attachments",
    "login.username",
    "login.uris",
    "folder",
  ])
    index.field(field)
  const items: (LoginItem | NoteItem)[] = [...vault.items, ...vault.notes]
  for (const item of items) {
    const login = "username" in item ? item : undefined
    const username = login?.username ?? ""
    index.add({
      id: item.id,
      shortid: item.id.slice(0, 8),
      organizationid: item.grouping.organizationId ?? "",
      name: item.name,
      subtitle: username,
      notes: item.searchNotes ?? "",
      fields: item.searchFields ?? "",
      attachments: files.get(item.id) ?? "",
      "login.username": username,
      "login.uris":
        login?.uris.map((address) => hostOfSavedUri(address.uri)).join(" ") ??
        "",
      folder: folders.get(item.grouping.folderId ?? "") ?? "",
    })
  }
  return index.build()
}

export function advancedSearch(vault: Vault, query: string): SearchResults {
  const empty = { logins: [], notes: [] }
  // Bound expensive wildcard and fuzzy expansions on the background thread.
  if (
    !query ||
    query.length > 256 ||
    /~(?:[3-9]|\d{2})/.test(query) ||
    (query.includes("~") &&
      query
        .split(/\s+/)
        .some(
          (term) =>
            term.includes("~") && (term.length > 48 || term.includes("*")),
        )) ||
    (query.match(/\*/g)?.length ?? 0) > 8
  )
    return empty
  let index = indexes.get(vault)
  if (!index) {
    index = build(vault)
    indexes.set(vault, index)
  }
  try {
    const matches = new Set(index.search(query).map((result) => result.ref))
    return {
      logins: vault.items
        .filter((item) => matches.has(item.id))
        .map(searchSummaryOf),
      notes: vault.notes
        .filter((item) => matches.has(item.id))
        .map(noteSummaryOf),
    }
  } catch (error) {
    // A query can be incomplete while typing.
    if (error instanceof lunr.QueryParseError) return empty
    throw error
  }
}
