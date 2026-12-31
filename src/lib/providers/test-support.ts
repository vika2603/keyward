import type { VaultInfo, VaultStatus } from "./types"

/** Return a fresh object so a lock or rename in one fixture cannot change another. */
export function passwordsAccount(status: VaultStatus = "ready"): VaultInfo {
  return { id: "apple", kind: "apple", label: "Passwords", status }
}

export function bitwardenAccount(
  id: string,
  label: string,
  status: VaultStatus = "ready",
): VaultInfo {
  return { id, kind: "bitwarden", label, status }
}
