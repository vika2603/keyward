import type {
  PasskeyDescriptor,
  PasskeyOption,
  PasskeySaveTarget,
  StoredPasskey,
} from "@/lib/passkeys/types"
import { credentialIdBase64Url } from "@/lib/passkeys/webauthn"
import type { PasskeySummary, VaultInfo } from "../types"
import { decryptFido2Credentials, type LoginItem } from "./decrypt"
import { isEditable } from "./item-helpers"
import { ciphersById } from "./item-lookup"
import type { Vault } from "./vault-cache"

/** Match the relying party and any supplied credential IDs for either the allow or exclude list. */
function matchesCredential(
  credential: StoredPasskey,
  normalizedRp: string,
  ids: ReadonlySet<string> | null,
): boolean {
  if (credential.rpId.trim().toLowerCase() !== normalizedRp) return false
  return !ids || ids.has(credentialIdBase64Url(credential.credentialId))
}

/** Public metadata shared by login details and the passkey chooser. */
export function passkeySummary(
  credential: StoredPasskey,
  item: LoginItem,
): PasskeySummary {
  return {
    credentialId: credential.credentialId,
    rpId: credential.rpId,
    userName: credential.userName || item.username,
    userDisplayName:
      credential.userDisplayName || credential.userName || item.name,
    creationDate: credential.creationDate,
  }
}

/** Collects matching non-reprompt passkeys for `rpId` from one unlocked Bitwarden vault. */
export function collectVaultPasskeys(
  vaultInfo: VaultInfo,
  vault: Vault,
  rpId: string,
  allowSet: ReadonlySet<string> | null,
): PasskeyOption[] {
  const normalizedRp = rpId.trim().toLowerCase()
  const cipherById = ciphersById(vault.ciphers)
  const options: PasskeyOption[] = []

  for (const item of vault.items) {
    if (item.reprompt) continue
    const cipher = cipherById.get(item.id)
    if (!cipher) continue
    for (const credential of decryptFido2Credentials(cipher, vault.keys)) {
      if (!matchesCredential(credential, normalizedRp, allowSet)) continue
      options.push({
        vaultId: vaultInfo.id,
        vaultName: vaultInfo.label,
        loginId: item.id,
        itemName: item.name,
        ...passkeySummary(credential, item),
      })
    }
  }
  return options
}

/** Returns true if any cipher in `vault` already stores a credential listed in `excludeCredentials`. */
export function hasExcludedPasskey(
  vault: Vault,
  rpId: string,
  excludeCredentials: readonly PasskeyDescriptor[],
): boolean {
  if (!excludeCredentials.length) return false
  const normalizedRp = rpId.trim().toLowerCase()
  const excluded = new Set(
    excludeCredentials.map((descriptor) => descriptor.id),
  )
  for (const cipher of vault.ciphers) {
    for (const credential of decryptFido2Credentials(cipher, vault.keys)) {
      if (matchesCredential(credential, normalizedRp, excluded)) return true
    }
  }
  return false
}

/** Group only the vaults already allowed by the site's rules. */
export function passkeyVaults(within: readonly VaultInfo[]) {
  return {
    ready: within.filter((vault) => vault.status === "ready"),
    lockedVaults: within.filter((vault) => vault.status === "locked"),
  }
}

/** Offer existing logins only if the matching item can be edited. */
export function passkeySaveTarget(
  vaultInfo: VaultInfo,
  vault: Vault,
  items: readonly LoginItem[],
): PasskeySaveTarget {
  const cipherById = ciphersById(vault.ciphers)
  const existingLogins = items
    .filter((item) => {
      const cipher = cipherById.get(item.id)
      return cipher !== undefined && isEditable(item, cipher)
    })
    .map((item) => ({
      id: item.id,
      title: item.name,
      username: item.username,
    }))
  return { vault: vaultInfo, existingLogins }
}
