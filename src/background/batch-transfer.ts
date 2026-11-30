import {
  type EditableNote,
  type Folder,
  type NewLogin,
  VaultError,
} from "@/lib/providers/types"
import { normalizeSiteInput } from "@/lib/site"
import { type BackupLogin, encryptVaultBackup } from "@/lib/vault-backup"
import type { Providers } from "./providers"

export type BatchConflictMode = "skip" | "update" | "create"

export interface BatchTransferInput {
  sourceVaultId: string
  targetVaultId: string
  /** `"all"` for the entire vault, `"none"` for unfiled items, or a specific folder ID. */
  folderId: string
  includeSubfolders: boolean
  conflict: BatchConflictMode
  move: boolean
}

export interface BatchTransferResult {
  created: number
  updated: number
  skipped: number
  moved: number
  failed: number
}

export interface EncryptedBackupResult {
  filename: string
  content: string
  loginCount: number
  noteCount: number
  folderCount: number
}

const FALLBACK_URL = new URL("https://localhost/")

function selectedFolderIds(
  folders: readonly Folder[],
  folderId: string,
  includeSubfolders: boolean,
): Set<string> | null {
  if (folderId === "all" || folderId === "none") return null
  const root = folders.find((folder) => folder.id === folderId)
  if (!root) throw new VaultError("Unknown folder", "notFound")
  const ids = new Set<string>([root.id])
  if (includeSubfolders) {
    const prefix = `${root.name}/`
    for (const folder of folders) {
      if (folder.name.startsWith(prefix)) ids.add(folder.id)
    }
  }
  return ids
}

function matchesFolderSelection(
  itemFolderId: string | null | undefined,
  folderId: string,
  matchingIds: ReadonlySet<string> | null,
): boolean {
  if (folderId === "all") return true
  if (folderId === "none") return !itemFolderId
  return Boolean(itemFolderId && matchingIds?.has(itemFolderId))
}

function primaryUrlOf(uris: readonly { uri: string }[]): URL | null {
  for (const website of uris) {
    const parsed = normalizeSiteInput(website.uri)
    if (parsed) return parsed
  }
  return null
}

/**
 * Batch copies or moves logins (including passkeys) and secure notes from one unlocked Bitwarden
 * vault to another, recreating matching folders by name in the destination vault.
 */
export async function batchTransferVault(
  providers: Providers,
  input: BatchTransferInput,
): Promise<BatchTransferResult> {
  const {
    sourceVaultId,
    targetVaultId,
    folderId,
    includeSubfolders,
    conflict,
    move,
  } = input
  if (sourceVaultId === targetVaultId) {
    throw new VaultError(
      "Choose a different vault as the destination",
      "invalidInput",
    )
  }

  const sourceProvider = providers.providerOf(sourceVaultId)
  const targetProvider = providers.providerOf(targetVaultId)
  if (
    sourceProvider.kind !== "bitwarden" ||
    targetProvider.kind !== "bitwarden" ||
    !sourceProvider.allItems ||
    !sourceProvider.editable ||
    !targetProvider.saveNote
  ) {
    throw new VaultError(
      "Batch migration is supported between unlocked Bitwarden vaults only",
      "unsupported",
    )
  }

  const sourceContents = await sourceProvider.allItems(sourceVaultId)
  const sourceFolders = sourceContents.groups?.folders ?? []
  const matchingFolderIds = selectedFolderIds(
    sourceFolders,
    folderId,
    includeSubfolders,
  )

  const sourceFolderNames = new Map(
    sourceFolders.map((folder) => [folder.id, folder.name]),
  )
  const existingTargetFolders = targetProvider.folders
    ? await targetProvider.folders(targetVaultId)
    : []
  const targetFolderByName = new Map(
    existingTargetFolders.map((folder) => [folder.name, folder.id]),
  )

  const ensureTargetFolder = async (
    srcFolderId: string | null | undefined,
  ): Promise<string | null> => {
    if (!srcFolderId) return null
    const name = sourceFolderNames.get(srcFolderId)
    if (!name) return null
    const existingId = targetFolderByName.get(name)
    if (existingId) return existingId
    if (!targetProvider.createFolder) return null
    const created = await targetProvider.createFolder(targetVaultId, name)
    targetFolderByName.set(name, created.id)
    return created.id
  }

  const targetContents = targetProvider.allItems
    ? await targetProvider.allItems(targetVaultId)
    : null
  const existingNoteNames = new Set(
    (targetContents?.notes ?? []).map((note) => note.name.trim().toLowerCase()),
  )

  const result: BatchTransferResult = {
    created: 0,
    updated: 0,
    skipped: 0,
    moved: 0,
    failed: 0,
  }

  const loginsToTransfer = sourceContents.logins.filter((login) =>
    matchesFolderSelection(
      login.grouping?.folderId,
      folderId,
      matchingFolderIds,
    ),
  )
  for (const summary of loginsToTransfer) {
    try {
      const details = await sourceProvider.details(
        sourceVaultId,
        summary.id,
        null,
      )
      if (details.secretsWithheld) {
        result.skipped++
        continue
      }
      const editable = details.editable
        ? await sourceProvider.editable(sourceVaultId, summary.id)
        : null
      const credential = editable
        ? null
        : await sourceProvider.credential(sourceVaultId, summary.id, null)
      const uris = editable
        ? editable.uris
        : details.uris.map((uri) => ({ uri, match: null }))
      const lookupUrl = primaryUrlOf(uris)
      const username = editable?.username ?? credential?.username ?? ""
      const password = editable?.password ?? credential?.password ?? ""

      const existing =
        lookupUrl && username
          ? await targetProvider
              .findExisting(targetVaultId, lookupUrl, username, password)
              .catch(() => null)
          : null

      if (existing && conflict === "skip") {
        result.skipped++
        continue
      }

      const passkeys = sourceProvider.passkeys
        ? await sourceProvider.passkeys(sourceVaultId, summary.id)
        : []
      const destFolderId = await ensureTargetFolder(summary.grouping?.folderId)
      const newLogin: NewLogin = {
        url: lookupUrl ?? FALLBACK_URL,
        username,
        password,
        details: {
          name: editable?.name ?? details.name ?? summary.title,
          notes: editable?.notes ?? details.notes ?? "",
          totp: editable?.totp ?? "",
          customFields: editable?.customFields ?? details.customFields ?? [],
          folderId: destFolderId,
          reprompt: editable?.reprompt === true,
          uris,
          fido2Credentials: passkeys.length ? passkeys : undefined,
        },
      }

      let updatedOnly = false
      if (existing && conflict === "update" && existing.editable !== false) {
        await targetProvider.update(targetVaultId, existing.loginId, newLogin)
        result.updated++
        updatedOnly = true
      } else {
        await targetProvider.save(targetVaultId, newLogin)
        result.created++
      }

      // Only trash the source when a full copy was created; password-only updates keep source metadata safe.
      if (move && !updatedOnly && details.editable && sourceProvider.remove) {
        await sourceProvider.remove(sourceVaultId, summary.id)
        result.moved++
      }
    } catch {
      result.failed++
    }
  }

  const notesToTransfer = sourceContents.notes.filter((note) =>
    matchesFolderSelection(
      note.grouping?.folderId,
      folderId,
      matchingFolderIds,
    ),
  )
  for (const summary of notesToTransfer) {
    try {
      if (!sourceProvider.note) continue
      const details = await sourceProvider.note(sourceVaultId, summary.id)
      if (details.withheld) {
        result.skipped++
        continue
      }
      const normalizedName = details.name.trim().toLowerCase()
      if (conflict === "skip" && existingNoteNames.has(normalizedName)) {
        result.skipped++
        continue
      }
      const editable =
        details.editable && sourceProvider.editableNote
          ? await sourceProvider.editableNote(sourceVaultId, summary.id)
          : null
      const destFolderId = await ensureTargetFolder(summary.grouping?.folderId)
      const payload: EditableNote = {
        name: editable?.name ?? details.name,
        text: editable?.text ?? details.text ?? "",
        customFields: editable?.customFields ?? details.customFields ?? [],
        folderId: destFolderId,
        reprompt: editable?.reprompt === true,
      }
      await targetProvider.saveNote(targetVaultId, payload)
      existingNoteNames.add(normalizedName)
      result.created++
      if (move && details.editable && sourceProvider.remove) {
        await sourceProvider.remove(sourceVaultId, summary.id)
        result.moved++
      }
    } catch {
      result.failed++
    }
  }

  return result
}

/** Exports an unlocked Bitwarden vault as a passphrase-encrypted JSON backup. */
export async function exportEncryptedVaultBackup(
  providers: Providers,
  vaultId: string,
  passphrase: string,
): Promise<EncryptedBackupResult> {
  if (passphrase.length < 8) {
    throw new VaultError(
      "Backup passphrase must be at least 8 characters",
      "invalidInput",
    )
  }
  const vault = await providers.vault(vaultId)
  const provider = providers.providerOf(vaultId)
  if (provider.kind !== "bitwarden" || !provider.allItems) {
    throw new VaultError(
      "Encrypted backup is supported for unlocked Bitwarden vaults only",
      "unsupported",
    )
  }
  const contents = await provider.allItems(vaultId)
  const folders = contents.groups?.folders ?? []

  const logins: BackupLogin[] = []
  for (const summary of contents.logins) {
    const details = await provider.details(vaultId, summary.id, null)
    if (details.secretsWithheld) continue
    const passkeys = provider.passkeys
      ? await provider.passkeys(vaultId, summary.id)
      : []
    const extraPasskeys = passkeys.length ? { fido2Credentials: passkeys } : {}
    if (details.editable && provider.editable) {
      logins.push({
        ...(await provider.editable(vaultId, summary.id)),
        ...extraPasskeys,
      })
      continue
    }
    const credential = await provider.credential(vaultId, summary.id, null)
    logins.push({
      name: details.name ?? summary.title,
      username: credential.username,
      password: credential.password,
      uris: details.uris.map((uri) => ({ uri, match: null })),
      notes: details.notes ?? "",
      totp: "",
      customFields: details.customFields ?? [],
      folderId: summary.grouping?.folderId ?? null,
      ...extraPasskeys,
    })
  }

  const notes: EditableNote[] = []
  if (provider.note) {
    for (const summary of contents.notes) {
      const details = await provider.note(vaultId, summary.id)
      if (details.withheld) continue
      if (details.editable && provider.editableNote) {
        notes.push(await provider.editableNote(vaultId, summary.id))
      } else {
        notes.push({
          name: details.name,
          text: details.text ?? "",
          customFields: details.customFields ?? [],
          folderId: summary.grouping?.folderId ?? null,
        })
      }
    }
  }

  const exportedAt = new Date().toISOString()
  const encrypted = await encryptVaultBackup(
    {
      vaultLabel: vault.label,
      exportedAt,
      folders,
      logins,
      notes,
    },
    passphrase,
  )
  const dateStamp = exportedAt.slice(0, 10)
  const safeName = vault.label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
  return {
    filename: `keyward-backup-${safeName || "vault"}-${dateStamp}.json`,
    content: JSON.stringify(encrypted, null, 2),
    loginCount: logins.length,
    noteCount: notes.length,
    folderCount: folders.length,
  }
}
