import type { SaveTarget } from "@/background/api"
import type { VaultInfo } from "@/lib/providers/types"

/**
 * Whether the system asks the user to confirm before the vault hands out or stores a password, as
 * macOS does for Passwords with Touch ID, so a view says so while it waits. A background older
 * than the view leaves the flag out; Passwords is then the vault that confirms.
 */
export function confirmsWithSystem(vault: VaultInfo): boolean {
  return vault.confirmsWithSystem ?? vault.kind === "apple"
}

/**
 * Whether the vault files items in folders the user manages, so the popup filters and manages
 * them. A background older than the view leaves the flag out; Bitwarden accounts then keep folders.
 */
export function keepsFolders(vault: VaultInfo): boolean {
  return vault.keepsFolders ?? vault.kind === "bitwarden"
}

/**
 * Whether the vault keeps a new login's name, folder, notes and other details, so the add form
 * asks for them. Without the flag from an older background, Bitwarden accounts keep them.
 */
export function keepsLoginDetails(target: SaveTarget): boolean {
  return target.keepsLoginDetails ?? target.kind === "bitwarden"
}

/**
 * Whether the vault takes a new login only with a password. Without the flag from an older
 * background, Passwords is the vault that needs one.
 */
export function needsPassword(target: SaveTarget): boolean {
  return target.needsPassword ?? target.kind === "apple"
}

/** Older backgrounds only exposed the provider kind for these fields. */
export function needsUsernameAndSite(target: SaveTarget): boolean {
  return target.needsUsernameAndSite ?? target.kind === "apple"
}

export function setsUpCodeInApp(vault: VaultInfo): boolean {
  return vault.setsUpCodeInApp ?? vault.kind === "apple"
}
