import type {
  PasskeyDescriptor,
  PasskeyOption,
  StoredPasskey,
} from "@/lib/passkeys/types"
import { credentialIdBase64Url } from "@/lib/passkeys/webauthn"
import type { PasskeySummary, VaultInfo } from "../types"
import { decryptFido2Credentials, type LoginItem } from "./decrypt"
import { ciphersById } from "./item-lookup"
import type { Vault } from "./vault-cache"

/** Whether a passkey is for the relying party and, given an allow list, on it. */
function isOffered(
  credential: StoredPasskey,
  normalizedRp: string,
  allowSet: ReadonlySet<string> | null,
): boolean {
  if (credential.rpId.trim().toLowerCase() !== normalizedRp) return false
  return (
    !allowSet || allowSet.has(credentialIdBase64Url(credential.credentialId))
  )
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
      if (!isOffered(credential, normalizedRp, allowSet)) continue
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
      if (
        credential.rpId.trim().toLowerCase() === normalizedRp &&
        excluded.has(credentialIdBase64Url(credential.credentialId))
      ) {
        return true
      }
    }
  }
  return false
}
