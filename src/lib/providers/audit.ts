import type { StrengthScore } from "@/lib/password-strength"
import type { LoginSummary, VaultInfo } from "./types"

export interface SecurityAuditFinding {
  vault: VaultInfo
  login: LoginSummary
  score?: StrengthScore
  reuseCount?: number
  changePasswordUrl: string | null
}

export interface CrossVaultConflictEntry {
  vault: VaultInfo
  login: LoginSummary
  editable: boolean
  modified?: number
  passwordModified?: number
  /** When the item was created; left out by an older background. */
  created?: number
}

export interface CrossVaultConflict {
  /** Shared registrable domain (e.g. `github.com`). */
  site: string
  username: string
  /** `"mismatch"` when vaults hold different passwords; `"duplicate"` when passwords match. */
  kind: "mismatch" | "duplicate"
  /** Sorted by password date, newest first, so the first entry is the preferred sync source. */
  entries: CrossVaultConflictEntry[]
}

export interface SecurityAuditReport {
  weak: SecurityAuditFinding[]
  reused: SecurityAuditFinding[]
  insecureHttp: SecurityAuditFinding[]
  conflicts: CrossVaultConflict[]
  totalChecked: number
}
