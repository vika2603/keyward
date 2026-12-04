import type { Handlers } from "@/lib/messaging"
import { VaultError, type VaultInfo } from "@/lib/providers/types"
import { keyLabel } from "@/lib/totp"
import type { BackgroundApi } from "../api"
import { batchTransferVault } from "../batch-transfer"
import { finishSetup, pendingSetup } from "../code-setup"
import { MAX_PASSWORD_LENGTH } from "../limits"
import type { Providers } from "../providers"
import { defaultTarget, saveTargetOf, saveTargets } from "../save-targets"
import {
  transferLogin,
  transferNote,
  transferNoteTargets,
  transferTargets,
} from "../transfer"
import { exportEncryptedVaultBackup } from "../vault-backup-export"
import { namedVault, namedVaultWith } from "./capabilities"
import { connectPages, popupOnly } from "./request-context"
import {
  batchConflict,
  newLoginDetailsInput,
  optionalFolderId,
  optionalText,
  requireBoolean,
  requireText,
  siteInput,
  transferConflict,
} from "./validation"

export function popupSaveHandlers(providers: Providers) {
  return {
    "popup.saveTargets": {
      allow: popupOnly,
      handle: async ({ site }) => {
        const ready = await providers.savable()
        const url = siteInput(site)
        const targets = url ? await saveTargets(providers, url) : ready
        return {
          targets: targets.map((vault) => saveTargetOf(providers, vault)),
          defaultTarget: await defaultTarget(targets, url),
          unsupported: url
            ? ready.filter(
                (vault) => !providers.providerOf(vault.id).canSave(url),
              )
            : [],
        }
      },
    },
    "popup.saveLogin": {
      allow: popupOnly,
      handle: async ({
        vaultId,
        site,
        username,
        password,
        details,
        attempt,
      }) => {
        const url = siteInput(site)
        if (!url) throw new VaultError("Not a web address", "invalidSite")
        const checkedUsername = requireText(username, "username").trim()
        const checkedPassword = requireText(
          password,
          "password",
          MAX_PASSWORD_LENGTH,
        )
        if (!checkedUsername && !checkedPassword)
          throw new VaultError("No username or password", "invalidInput")
        const vault = namedVault(providers, vaultId)
        const targets = await saveTargets(providers, url)
        if (!targets.some((target) => target.id === vault.vaultId)) {
          throw new VaultError(
            "The chosen place is not available",
            "unknownVault",
          )
        }
        await vault.provider.save(
          vault.vaultId,
          {
            url,
            username: checkedUsername,
            password: checkedPassword,
            details: newLoginDetailsInput(details),
          },
          optionalText(attempt, "attempt") ?? undefined,
        )
        return null
      },
    },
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
      handle: async ({
        sourceVaultId,
        loginId,
        targetVaultId,
        conflict,
        move,
        folderId,
        importTotp,
        attempt,
      }) => {
        const source = namedVault(providers, sourceVaultId)
        const target = namedVault(providers, targetVaultId)
        return transferLogin(providers, {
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
        })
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
      handle: async ({
        sourceVaultId,
        noteId,
        targetVaultId,
        move,
        folderId,
        attempt,
      }) => {
        const source = namedVault(providers, sourceVaultId)
        const target = namedVault(providers, targetVaultId)
        return transferNote(providers, {
          sourceVaultId: source.vaultId,
          noteId: requireText(noteId, "noteId"),
          targetVaultId: target.vaultId,
          move: requireBoolean(move, "move"),
          folderId: optionalFolderId(folderId),
          attempt: optionalText(attempt, "attempt") ?? undefined,
        })
      },
    },
    "options.vaultFolders": {
      allow: connectPages,
      handle: async ({ vaultId }) => {
        const vault = namedVault(providers, vaultId)
        return vault.provider.folders
          ? vault.provider.folders(vault.vaultId)
          : []
      },
    },
    "options.batchTransfer": {
      allow: connectPages,
      handle: async ({
        sourceVaultId,
        targetVaultId,
        folderId,
        includeSubfolders,
        conflict,
        move,
      }) => {
        const source = namedVault(providers, sourceVaultId)
        const target = namedVault(providers, targetVaultId)
        return batchTransferVault(providers, {
          sourceVaultId: source.vaultId,
          targetVaultId: target.vaultId,
          folderId: requireText(folderId, "folderId"),
          includeSubfolders: requireBoolean(
            includeSubfolders,
            "includeSubfolders",
          ),
          conflict: batchConflict(conflict),
          move: requireBoolean(move, "move"),
        })
      },
    },
    "options.exportEncryptedBackup": {
      allow: connectPages,
      handle: async ({ vaultId, passphrase }) => {
        const vault = namedVault(providers, vaultId)
        return exportEncryptedVaultBackup(
          providers,
          vault.vaultId,
          requireText(passphrase, "passphrase"),
        )
      },
    },
    "popup.codeSetup": {
      allow: popupOnly,
      handle: async () => {
        const { uri, page } = await pendingSetup()
        const vaults = await providers.loginsForPage(page)
        const setupOf = (vault: VaultInfo) =>
          providers.providerOf(vault.id).codeSetup?.(vault.id, page) ?? null
        const ready = vaults.filter((vault) => vault.status === "ready")
        const appVaultIds = ready
          .filter((vault) => setupOf(vault) === "app")
          .map((vault) => vault.id)
        return {
          host: page.hostname,
          ...keyLabel(uri),
          apple: appVaultIds.length > 0,
          appVaultIds,
          vaults: ready.filter(
            (vault) => setupOf(vault) === "login" && !vault.error,
          ),
          locked: vaults
            .filter((vault) => vault.status === "locked" && setupOf(vault))
            .map(({ logins: _, ...info }) => info),
        }
      },
    },
    "popup.setUpCode": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId }) => {
        const { uri, page } = await pendingSetup()
        const vault = namedVaultWith(providers, vaultId, "setUpCode")
        await vault.provider.setUpCode(
          vault.vaultId,
          optionalText(loginId, "loginId"),
          page,
          uri,
        )
        await finishSetup()
        return null
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
