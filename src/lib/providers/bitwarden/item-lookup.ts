import { VaultError } from "../types"
import { valueAt } from "./api"
import { CIPHER_TYPE_LOGIN, CIPHER_TYPE_SECURE_NOTE } from "./cipher-types"
import { decryptLogin, decryptNote, isNonLogin } from "./decrypt"
import type { Vault } from "./vault-cache"

/** Indexes raw Bitwarden ciphers by their string `Id` for O(1) lookups. */
export function ciphersById(
  ciphers: readonly Record<string, unknown>[],
): Map<string, Record<string, unknown>> {
  return new Map(
    ciphers.map((cipher) => [String(valueAt(cipher, "Id")), cipher]),
  )
}

/** Archived and trashed ciphers mix logins and notes, unlike the active lists. */
function inactiveCipher(
  vault: Vault,
  id: string,
  type: typeof CIPHER_TYPE_LOGIN | typeof CIPHER_TYPE_SECURE_NOTE,
) {
  const matches = (cipher: Record<string, unknown>) =>
    valueAt(cipher, "Id") === id &&
    (type === CIPHER_TYPE_LOGIN
      ? valueAt(cipher, "Type") === type
      : isNonLogin(valueAt(cipher, "Type")))
  return (
    vault.trashedCiphers.find(matches) ?? vault.archivedCiphers.find(matches)
  )
}

export function isNoteId(vault: Vault, id: string): boolean {
  return (
    vault.notes.some((note) => note.id === id) ||
    inactiveCipher(vault, id, CIPHER_TYPE_SECURE_NOTE) !== undefined
  )
}

/** The extension's own views may open archived and trashed logins. Page fills must use active matches. */
export function findLogin(vault: Vault, id: string) {
  const cipher =
    vault.ciphers.find((entry) => valueAt(entry, "Id") === id) ??
    inactiveCipher(vault, id, CIPHER_TYPE_LOGIN)
  if (!cipher)
    throw new VaultError("The login does not match this page", "notFound")
  const item =
    vault.items.find((login) => login.id === id) ??
    decryptLogin(cipher, vault.keys)
  return { item, cipher }
}

/** Look up the encrypted note alongside its listing, including the archive and trash. */
export function findNote(vault: Vault, id: string) {
  const cipher =
    vault.noteCiphers.find((entry) => valueAt(entry, "Id") === id) ??
    inactiveCipher(vault, id, CIPHER_TYPE_SECURE_NOTE)
  if (!cipher) throw new VaultError("Unknown note", "notFound")
  const note =
    vault.notes.find((entry) => entry.id === id) ??
    decryptNote(cipher, vault.keys)
  return { item: note, cipher }
}
