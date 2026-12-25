import { searchMatcher } from "@/lib/search-text"
import type { Folder } from "../types"
import type { LoginItem, NoteItem } from "./decrypt"

/** Reuse the query and folder names for logins and notes, only for the duration of this search. */
export function itemSearch(folders: readonly Folder[], query: string) {
  const matches = searchMatcher(query)
  const folderNames = new Map(folders.map((folder) => [folder.id, folder.name]))

  // Search only the fields already selected for the index.
  function matchesItem(item: LoginItem | NoteItem): boolean {
    const { folderId } = item.grouping
    const folder = folderId ? folderNames.get(folderId) : ""
    const fields = [
      item.id,
      item.name,
      folder,
      item.searchNotes,
      item.searchFields,
    ]
    if ("username" in item) {
      fields.push(item.username)
      for (const { uri } of item.uris) fields.push(uri)
    }
    return matches(fields.join("\n"))
  }

  return <Item extends LoginItem | NoteItem>(items: readonly Item[]) =>
    items
      .filter(matchesItem)
      .sort((first, second) => first.name.localeCompare(second.name))
}
