import type { Handlers } from "@/lib/messaging"
import type { BackgroundApi } from "../api"
import type { Providers } from "../providers"
import { exportEncryptedVaultBackup } from "../vault-backup-export"
import { namedVault } from "./capabilities"
import { connectPages } from "./request-context"
import { requireText } from "./validation"

export function vaultToolHandlers(providers: Providers) {
  return {
    "options.vaultFolders": {
      allow: connectPages,
      handle: async ({ vaultId }) => {
        const vault = namedVault(providers, vaultId)
        return vault.provider.folders
          ? vault.provider.folders(vault.vaultId)
          : []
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
  } satisfies Partial<Handlers<BackgroundApi>>
}
