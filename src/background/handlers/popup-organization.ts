import type { Handlers } from "@/lib/messaging"
import { VaultError } from "@/lib/providers/types"
import type { BackgroundApi } from "../api"
import { MAX_FOLDER_ID_LENGTH } from "../limits"
import type { Providers } from "../providers"
import { namedVault, namedVaultWith } from "./capabilities"
import { popupOnly } from "./request-context"
import { requireBoolean, requireText } from "./validation"

function folderOrNull(value: unknown): string | null {
  if (value === null) return null
  const id = requireText(value, "folderId", MAX_FOLDER_ID_LENGTH)
  if (!id) throw new VaultError("Invalid folderId", "invalidInput")
  return id
}

/** Folders, collections, and actions common to different kinds of vault items. */
export function popupOrganizationHandlers(providers: Providers) {
  return {
    "popup.folders": {
      allow: popupOnly,
      handle: async ({ vaultId }) => {
        const vault = namedVault(providers, vaultId)
        return vault.provider.folders
          ? vault.provider.folders(vault.vaultId)
          : []
      },
    },
    "popup.groups": {
      allow: popupOnly,
      handle: async ({ vaultId }) => {
        const vault = namedVault(providers, vaultId)
        return vault.provider.groups
          ? vault.provider.groups(vault.vaultId)
          : { organizations: [], folders: [], collections: [] }
      },
    },
    "popup.createFolder": {
      allow: popupOnly,
      handle: ({ vaultId, name }) => {
        const vault = namedVaultWith(providers, vaultId, "createFolder")
        return vault.provider.createFolder(
          vault.vaultId,
          requireText(name, "name"),
        )
      },
    },
    "popup.renameFolder": {
      allow: popupOnly,
      handle: async ({ vaultId, folderId, name }) => {
        const vault = namedVaultWith(providers, vaultId, "renameFolder")
        await vault.provider.renameFolder(
          vault.vaultId,
          requireText(folderId, "folderId"),
          requireText(name, "name"),
        )
        return null
      },
    },
    "popup.deleteFolder": {
      allow: popupOnly,
      handle: async ({ vaultId, folderId }) => {
        const vault = namedVaultWith(providers, vaultId, "deleteFolder")
        await vault.provider.deleteFolder(
          vault.vaultId,
          requireText(folderId, "folderId"),
        )
        return null
      },
    },
    "popup.cloneItem": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId }) => {
        const vault = namedVaultWith(providers, vaultId, "clone")
        await vault.provider.clone(vault.vaultId, requireText(itemId, "itemId"))
        return null
      },
    },
    "popup.archiveItem": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId }) => {
        const vault = namedVaultWith(providers, vaultId, "archive")
        await vault.provider.archive(
          vault.vaultId,
          requireText(itemId, "itemId"),
        )
        return null
      },
    },
    "popup.unarchiveItem": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId }) => {
        const vault = namedVaultWith(providers, vaultId, "unarchive")
        await vault.provider.unarchive(
          vault.vaultId,
          requireText(itemId, "itemId"),
        )
        return null
      },
    },
    "popup.restoreItem": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId }) => {
        const vault = namedVaultWith(providers, vaultId, "restore")
        await vault.provider.restore(
          vault.vaultId,
          requireText(itemId, "itemId"),
        )
        return null
      },
    },
    "popup.purgeItem": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId }) => {
        const vault = namedVaultWith(providers, vaultId, "purge")
        await vault.provider.purge(vault.vaultId, requireText(itemId, "itemId"))
        return null
      },
    },
    "popup.addToCollection": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId, collectionId }) => {
        const vault = namedVaultWith(providers, vaultId, "addToCollection")
        await vault.provider.addToCollection(
          vault.vaultId,
          requireText(itemId, "itemId"),
          requireText(collectionId, "collectionId"),
        )
        return null
      },
    },
    "popup.removeFromCollection": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId, collectionId }) => {
        const vault = namedVaultWith(providers, vaultId, "removeFromCollection")
        await vault.provider.removeFromCollection(
          vault.vaultId,
          requireText(itemId, "itemId"),
          requireText(collectionId, "collectionId"),
        )
        return null
      },
    },
    "popup.moveToFolder": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId, fromFolderId, folderId }) => {
        const vault = namedVaultWith(providers, vaultId, "moveToFolder")
        await vault.provider.moveToFolder(
          vault.vaultId,
          requireText(itemId, "itemId"),
          folderOrNull(fromFolderId),
          folderOrNull(folderId),
        )
        return null
      },
    },
    "popup.setFavorite": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId, favorite }) => {
        const vault = namedVaultWith(providers, vaultId, "setFavorite")
        await vault.provider.setFavorite(
          vault.vaultId,
          requireText(itemId, "itemId"),
          requireBoolean(favorite, "favorite"),
        )
        return null
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
