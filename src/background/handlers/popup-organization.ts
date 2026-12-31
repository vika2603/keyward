import type { Handlers } from "@/lib/messaging"
import { VaultError } from "@/lib/providers/types"
import { parentArg } from "@/lib/trace-method"
import type { BackgroundApi } from "../api"
import { MAX_FOLDER_ID_LENGTH } from "../limits"
import type { Providers } from "../providers"
import { namedVault, namedVaultWith } from "./capabilities"
import { popupOnly } from "./senders"
import { requireBoolean, requireText } from "./validation"

function folderOrNull(value: unknown): string | null {
  if (value === null) return null
  const id = requireText(value, "folderId", MAX_FOLDER_ID_LENGTH)
  if (!id) throw new VaultError("Invalid folderId", "invalidInput")
  return id
}

type ItemAction =
  | "clone"
  | "archive"
  | "unarchive"
  | "restore"
  | "purge"
  | "addToCollection"
  | "removeFromCollection"
  | "moveToFolder"
  | "setFavorite"

/** Folders, collections, and actions common to different kinds of vault items. */
export function popupOrganizationHandlers(providers: Providers) {
  function itemAction(action: ItemAction) {
    return popupOnly.ack((input: Record<string, unknown>, sender) => {
      const { provider, vaultId } = namedVaultWith(
        providers,
        input.vaultId,
        action,
      )
      const id = requireText(input.itemId, "itemId")
      const parent = parentArg(sender.activityId)
      switch (action) {
        case "addToCollection":
        case "removeFromCollection":
          return provider[action](
            vaultId,
            id,
            requireText(input.collectionId, "collectionId"),
            ...parent,
          )
        case "moveToFolder":
          return provider[action](
            vaultId,
            id,
            folderOrNull(input.fromFolderId),
            folderOrNull(input.folderId),
            ...parent,
          )
        case "setFavorite":
          return provider[action](
            vaultId,
            id,
            requireBoolean(input.favorite, "favorite"),
            ...parent,
          )
        default:
          return provider[action](vaultId, id, ...parent)
      }
    })
  }

  return {
    "popup.folders": popupOnly(async ({ vaultId }, sender) => {
      const vault = namedVault(providers, vaultId)
      return vault.provider.folders
        ? vault.provider.folders(vault.vaultId, ...parentArg(sender.activityId))
        : []
    }),
    "popup.groups": popupOnly(async ({ vaultId }, sender) => {
      const vault = namedVault(providers, vaultId)
      return vault.provider.groups
        ? vault.provider.groups(vault.vaultId, ...parentArg(sender.activityId))
        : { organizations: [], folders: [], collections: [] }
    }),
    "popup.createFolder": popupOnly(({ vaultId, name }, sender) => {
      const vault = namedVaultWith(providers, vaultId, "createFolder")
      return vault.provider.createFolder(
        vault.vaultId,
        requireText(name, "name"),
        ...parentArg(sender.activityId),
      )
    }),
    "popup.renameFolder": popupOnly.ack(
      async ({ vaultId, folderId, name }, sender) => {
        const vault = namedVaultWith(providers, vaultId, "renameFolder")
        await vault.provider.renameFolder(
          vault.vaultId,
          requireText(folderId, "folderId"),
          requireText(name, "name"),
          ...parentArg(sender.activityId),
        )
      },
    ),
    "popup.deleteFolder": popupOnly.ack(
      async ({ vaultId, folderId }, sender) => {
        const vault = namedVaultWith(providers, vaultId, "deleteFolder")
        await vault.provider.deleteFolder(
          vault.vaultId,
          requireText(folderId, "folderId"),
          ...parentArg(sender.activityId),
        )
      },
    ),
    "popup.cloneItem": itemAction("clone"),
    "popup.archiveItem": itemAction("archive"),
    "popup.unarchiveItem": itemAction("unarchive"),
    "popup.restoreItem": itemAction("restore"),
    "popup.purgeItem": itemAction("purge"),
    "popup.addToCollection": itemAction("addToCollection"),
    "popup.removeFromCollection": itemAction("removeFromCollection"),
    "popup.moveToFolder": itemAction("moveToFolder"),
    "popup.setFavorite": itemAction("setFavorite"),
  } satisfies Partial<Handlers<BackgroundApi>>
}
