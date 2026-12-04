import type { VaultInfo } from "@/lib/providers/types"

/**
 * Whether the system asks the user to confirm before the vault hands out or stores a password, as
 * macOS does for Passwords with Touch ID, so a view says so while it waits. A background older
 * than the view leaves the flag out; Passwords is then the vault that confirms.
 */
export function confirmsWithSystem(vault: VaultInfo): boolean {
  return vault.confirmsWithSystem ?? vault.kind === "apple"
}
