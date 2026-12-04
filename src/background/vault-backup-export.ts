import { type EditableNote, VaultError } from "@/lib/providers/types"
import { type BackupLogin, encryptVaultBackup } from "@/lib/vault-backup"
import { readFullLogin, readFullNote } from "./full-item"
import type { Providers } from "./providers"

export interface EncryptedBackupResult {
  filename: string
  content: string
  loginCount: number
  noteCount: number
  folderCount: number
}

/**
 * Exports an unlocked Bitwarden vault as a passphrase-encrypted JSON backup. Each item keeps the
 * folder the vault lists it in; items the vault withholds until the master password is entered
 * again are left out.
 */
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
    const read = await readFullLogin(provider, vaultId, summary.id)
    if (read.withheld) continue
    logins.push({ ...read.item, folderId: summary.grouping?.folderId ?? null })
  }

  const notes: EditableNote[] = []
  if (provider.note) {
    for (const summary of contents.notes) {
      const read = await readFullNote(provider, vaultId, summary.id)
      if (read.withheld) continue
      notes.push({ ...read.item, folderId: summary.grouping?.folderId ?? null })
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
