import type { Handlers } from "@/lib/messaging"
import { parentArg } from "@/lib/trace-method"
import type { BackgroundApi } from "../api"
import { batchTransferVault } from "../batch-transfer"
import type { Providers } from "../providers"
import {
  transferLogin,
  transferNote,
  transferNoteTargets,
  transferTargets,
} from "../transfer"
import { namedVault } from "./capabilities"
import { connectPages, popupOnly } from "./request-context"
import {
  batchConflict,
  optionalFolderId,
  optionalText,
  requireBoolean,
  requireText,
  transferConflict,
} from "./validation"

export function transferHandlers(providers: Providers) {
  return {
    "popup.transferTargets": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId }) => {
        const vault = namedVault(providers, vaultId)
        return transferTargets(
          providers,
          vault.vaultId,
          requireText(loginId, "loginId"),
        )
      },
    },
    "popup.transferLogin": {
      allow: popupOnly,
      handle: async (
        {
          sourceVaultId,
          loginId,
          targetVaultId,
          conflict,
          move,
          folderId,
          importTotp,
          attempt,
        },
        sender,
      ) => {
        const source = namedVault(providers, sourceVaultId)
        const target = namedVault(providers, targetVaultId)
        return transferLogin(
          providers,
          {
            sourceVaultId: source.vaultId,
            loginId: requireText(loginId, "loginId"),
            targetVaultId: target.vaultId,
            conflict: transferConflict(conflict),
            move: requireBoolean(move, "move"),
            folderId: optionalFolderId(folderId),
            importTotp:
              importTotp === undefined
                ? false
                : requireBoolean(importTotp, "importTotp"),
            attempt: optionalText(attempt, "attempt") ?? undefined,
          },
          sender.activityId,
        )
      },
    },
    "popup.transferNoteTargets": {
      allow: popupOnly,
      handle: async ({ vaultId, noteId }) => {
        const vault = namedVault(providers, vaultId)
        return transferNoteTargets(
          providers,
          vault.vaultId,
          requireText(noteId, "noteId"),
        )
      },
    },
    "popup.transferNote": {
      allow: popupOnly,
      handle: async (
        { sourceVaultId, noteId, targetVaultId, move, folderId, attempt },
        sender,
      ) => {
        const source = namedVault(providers, sourceVaultId)
        const target = namedVault(providers, targetVaultId)
        return transferNote(
          providers,
          {
            sourceVaultId: source.vaultId,
            noteId: requireText(noteId, "noteId"),
            targetVaultId: target.vaultId,
            move: requireBoolean(move, "move"),
            folderId: optionalFolderId(folderId),
            attempt: optionalText(attempt, "attempt") ?? undefined,
          },
          sender.activityId,
        )
      },
    },
    "options.vaultFolders": {
      allow: connectPages,
      handle: async ({ vaultId }, sender) => {
        const vault = namedVault(providers, vaultId)
        return vault.provider.folders
          ? vault.provider.folders(
              vault.vaultId,
              ...parentArg(sender.activityId),
            )
          : []
      },
    },
    "options.batchTransfer": {
      allow: connectPages,
      handle: async (
        {
          sourceVaultId,
          targetVaultId,
          folderId,
          includeSubfolders,
          conflict,
          move,
        },
        sender,
      ) => {
        const source = namedVault(providers, sourceVaultId)
        const target = namedVault(providers, targetVaultId)
        return batchTransferVault(
          providers,
          {
            sourceVaultId: source.vaultId,
            targetVaultId: target.vaultId,
            folderId: requireText(folderId, "folderId"),
            includeSubfolders: requireBoolean(
              includeSubfolders,
              "includeSubfolders",
            ),
            conflict: batchConflict(conflict),
            move: requireBoolean(move, "move"),
          },
          sender.activityId,
        )
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
