import type { Handlers } from "@/lib/messaging"
import { VaultError } from "@/lib/providers/types"
import { parentArg } from "@/lib/trace-method"
import type { BackgroundApi } from "../api"
import { MAX_FOLDER_ID_LENGTH } from "../limits"
import type { Providers } from "../providers"
import {
  namedVault,
  popupVault,
  textArg,
  textPair,
  vaultFolders,
} from "./capabilities"
import { popupOnly } from "./senders"
import { requireBoolean, requireText } from "./validation"

function folderOrNull(value: unknown): string | null {
  if (value === null) return null
  const id = requireText(value, "folderId", MAX_FOLDER_ID_LENGTH)
  if (!id) throw new VaultError("Invalid folderId", "invalidInput")
  return id
}

const item = textArg("itemId")

/** Folders, collections, and actions common to different kinds of vault items. */
export function popupOrganizationHandlers(providers: Providers) {
  const { withResult, command } = popupVault(providers)
  return {
    "popup.folders": popupOnly(vaultFolders(providers)),
    "popup.groups": popupOnly(async ({ vaultId }, sender) => {
      const vault = namedVault(providers, vaultId)
      return vault.provider.groups
        ? vault.provider.groups(vault.vaultId, ...parentArg(sender.activityId))
        : { organizations: [], folders: [], collections: [] }
    }),
    "popup.createFolder": withResult((p) => p.createFolder, textArg("name")),
    "popup.renameFolder": command(
      (p) => p.renameFolder,
      textPair("folderId", "name"),
    ),
    "popup.deleteFolder": command((p) => p.deleteFolder, textArg("folderId")),
    "popup.cloneItem": command((p) => p.clone, item),
    "popup.archiveItem": command((p) => p.archive, item),
    "popup.unarchiveItem": command((p) => p.unarchive, item),
    "popup.restoreItem": command((p) => p.restore, item),
    "popup.purgeItem": command((p) => p.purge, item),
    "popup.addToCollection": command(
      (p) => p.addToCollection,
      textPair("itemId", "collectionId"),
    ),
    "popup.removeFromCollection": command(
      (p) => p.removeFromCollection,
      textPair("itemId", "collectionId"),
    ),
    "popup.moveToFolder": command(
      (p) => p.moveToFolder,
      ({ itemId, fromFolderId, folderId }) => [
        requireText(itemId, "itemId"),
        folderOrNull(fromFolderId),
        folderOrNull(folderId),
      ],
    ),
    "popup.setFavorite": command(
      (p) => p.setFavorite,
      ({ itemId, favorite }) => [
        requireText(itemId, "itemId"),
        requireBoolean(favorite, "favorite"),
      ],
    ),
  } satisfies Partial<Handlers<BackgroundApi>>
}
