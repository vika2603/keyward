import { searchMatcher } from "@/lib/search-text"
import type { Folder } from "../types"
import type { LoginItem, NoteItem } from "./decrypt"

/** Search the text already selected for the index. Never read additional fields for a query. */
export function searchItems<Item extends LoginItem | NoteItem>(
  items: readonly Item[],
  folders: readonly Folder[],
  query: string,
): Item[] {
  const matches = searchMatcher(query)
  const folderNames = new Map(folders.map((folder) => [folder.id, folder.name]))
  return items
    .filter((item) => {
      const { folderId } = item.grouping
      const folder = folderId ? folderNames.get(folderId) : ""
      const fields = [item.name, folder, item.searchableText]
      if ("username" in item) {
        fields.push(item.username, ...item.uris.map(({ uri }) => uri))
      }
      return matches(fields.join("\n"))
    })
    .sort((first, second) => first.name.localeCompare(second.name))
}
