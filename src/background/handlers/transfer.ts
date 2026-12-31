import type { Handlers } from "@/lib/messaging"
import type { BackgroundApi } from "../api"
import { batchTransferVault } from "../batch-transfer"
import type { Providers } from "../providers"
import {
  transferLogin,
  transferNote,
  transferNoteTargets,
  transferTargets,
} from "../transfer"
import { namedVault, vaultFolders } from "./capabilities"
import { connectPages, popupOnly } from "./senders"
import {
  batchConflict,
  optionalFolderId,
  optionalText,
  requireBoolean,
  requireText,
  transferConflict,
} from "./validation"

export function transferHandlers(providers: Providers) {
  const vaultPair = (input: {
    sourceVaultId?: unknown
    targetVaultId?: unknown
  }) => ({
    sourceVaultId: namedVault(providers, input.sourceVaultId).vaultId,
    targetVaultId: namedVault(providers, input.targetVaultId).vaultId,
  })
  return {
    "popup.transferTargets": popupOnly(async ({ vaultId, loginId }) =>
      transferTargets(
        providers,
        namedVault(providers, vaultId).vaultId,
        requireText(loginId, "loginId"),
      ),
    ),
    "popup.transferLogin": popupOnly(async (input, { activityId }) =>
      transferLogin(
        providers,
        {
          ...vaultPair(input),
          loginId: requireText(input.loginId, "loginId"),
          conflict: transferConflict(input.conflict),
          move: requireBoolean(input.move, "move"),
          folderId: optionalFolderId(input.folderId),
          importTotp:
            input.importTotp === undefined
              ? false
              : requireBoolean(input.importTotp, "importTotp"),
          attempt: optionalText(input.attempt, "attempt") ?? undefined,
        },
        activityId,
      ),
    ),
    "popup.transferNoteTargets": popupOnly(async ({ vaultId, noteId }) =>
      transferNoteTargets(
        providers,
        namedVault(providers, vaultId).vaultId,
        requireText(noteId, "noteId"),
      ),
    ),
    "popup.transferNote": popupOnly(async (input, { activityId }) =>
      transferNote(
        providers,
        {
          ...vaultPair(input),
          noteId: requireText(input.noteId, "noteId"),
          move: requireBoolean(input.move, "move"),
          folderId: optionalFolderId(input.folderId),
          attempt: optionalText(input.attempt, "attempt") ?? undefined,
        },
        activityId,
      ),
    ),
    "options.vaultFolders": connectPages(vaultFolders(providers)),
    "options.batchTransfer": connectPages(async (input, { activityId }) =>
      batchTransferVault(
        providers,
        {
          ...vaultPair(input),
          folderId: requireText(input.folderId, "folderId"),
          includeSubfolders: requireBoolean(
            input.includeSubfolders,
            "includeSubfolders",
          ),
          conflict: batchConflict(input.conflict),
          move: requireBoolean(input.move, "move"),
        },
        activityId,
      ),
    ),
  } satisfies Partial<Handlers<BackgroundApi>>
}
