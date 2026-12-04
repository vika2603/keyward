import { sha256, utf8 } from "@/lib/bytes"
import type { StrengthScore } from "@/lib/password-strength"
import { changePasswordUrlFor, isInsecureHttpUri } from "@/lib/security-check"
import { siteDomainOf } from "@/lib/site"
import type { LoginSummary, VaultInfo } from "../types"
import { valueAt } from "./api"
import { decryptDetails, decryptPassword, type LoginItem } from "./decrypt"
import { isEditable } from "./item-helpers"
import type { Vault } from "./vault-cache"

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
}

export interface CrossVaultConflict {
  /** Shared registrable domain (e.g. `github.com`). */
  site: string
  username: string
  /** `"mismatch"` when vaults hold different passwords; `"duplicate"` when passwords match. */
  kind: "mismatch" | "duplicate"
  /** Sorted newest-modified first so the first entry is the preferred sync source. */
  entries: CrossVaultConflictEntry[]
}

export interface SecurityAuditReport {
  weak: SecurityAuditFinding[]
  reused: SecurityAuditFinding[]
  insecureHttp: SecurityAuditFinding[]
  conflicts: CrossVaultConflict[]
  totalChecked: number
}

export interface AuditedVault {
  info: VaultInfo
  vault: Vault
}

/**
 * Audits all unlocked Bitwarden vaults locally for weak, reused, and HTTP-only login passwords.
 * Performs no network requests and skips reprompt-protected items.
 */
export async function runSecurityAudit(
  vaults: readonly AuditedVault[],
  summaryOf: (item: LoginItem) => LoginSummary,
): Promise<SecurityAuditReport> {
  // A service worker cannot import() at run time. The background is built as one classic script,
  // into which the bundler inlines this module and runs it on the first audit.
  const { evaluatePasswordStrength } = await import("@/lib/password-strength")
  const weak: SecurityAuditFinding[] = []
  const insecureHttp: SecurityAuditFinding[] = []
  const byPasswordDigest = new Map<
    string,
    {
      vault: VaultInfo
      login: LoginSummary
      changePasswordUrl: string | null
    }[]
  >()
  const byAccountKey = new Map<
    string,
    {
      site: string
      username: string
      entry: CrossVaultConflictEntry
      digest: string
    }[]
  >()
  let totalChecked = 0

  for (const { info: vaultInfo, vault } of vaults) {
    const cipherById = ciphersById(vault.ciphers)
    for (const item of vault.items) {
      if (item.reprompt) continue
      const cipher = cipherById.get(item.id)
      if (!cipher) continue
      const summary = summaryOf(item)
      const changePasswordUrl = changePasswordUrlFor(summary.host)
      totalChecked++

      if (item.uris.some(({ uri }) => isInsecureHttpUri(uri))) {
        insecureHttp.push({
          vault: vaultInfo,
          login: summary,
          changePasswordUrl,
        })
      }

      const password = decryptPassword(cipher, vault.keys)
      if (!password) continue
      const strength = evaluatePasswordStrength(password, [
        item.name,
        item.username,
        summary.host ?? "",
      ])
      if (strength.score <= 1) {
        weak.push({
          vault: vaultInfo,
          login: summary,
          score: strength.score,
          changePasswordUrl,
        })
      }
      const digest = (await sha256(utf8(password))).toBase64()
      const group = byPasswordDigest.get(digest) ?? []
      group.push({ vault: vaultInfo, login: summary, changePasswordUrl })
      byPasswordDigest.set(digest, group)

      const trimmedUser = item.username.trim()
      if (summary.host && trimmedUser) {
        const site = siteDomainOf(summary.host)
        const details = decryptDetails(cipher, vault.keys)
        const accountKey = `${site}\0${trimmedUser.toLowerCase()}`
        const accountGroup = byAccountKey.get(accountKey) ?? []
        accountGroup.push({
          site,
          username: trimmedUser,
          digest,
          entry: {
            vault: vaultInfo,
            login: summary,
            editable: isEditable(item, cipher),
            modified: details.modified,
            passwordModified: details.passwordModified,
          },
        })
        byAccountKey.set(accountKey, accountGroup)
      }
    }
  }

  const reused: SecurityAuditFinding[] = []
  for (const group of byPasswordDigest.values()) {
    if (group.length < 2) continue
    for (const entry of group) {
      reused.push({ ...entry, reuseCount: group.length })
    }
  }

  const conflicts: CrossVaultConflict[] = []
  for (const group of byAccountKey.values()) {
    const distinctVaults = new Set(group.map((item) => item.entry.vault.id))
    if (distinctVaults.size < 2) continue
    const distinctDigests = new Set(group.map((item) => item.digest))
    const kind: CrossVaultConflict["kind"] =
      distinctDigests.size > 1 ? "mismatch" : "duplicate"
    const entries = [...group]
      .map((item) => item.entry)
      .sort(
        (left, right) =>
          (right.passwordModified ?? right.modified ?? 0) -
          (left.passwordModified ?? left.modified ?? 0),
      )
    const first = group[0]
    if (!first) continue
    conflicts.push({
      site: first.site,
      username: first.username,
      kind,
      entries,
    })
  }
  conflicts.sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === "mismatch" ? -1 : 1
    return left.site.localeCompare(right.site)
  })

  return { weak, reused, insecureHttp, conflicts, totalChecked }
}

/** Indexes raw Bitwarden ciphers by their string `Id` for O(1) lookups. */
export function ciphersById(
  ciphers: readonly Record<string, unknown>[],
): Map<string, Record<string, unknown>> {
  return new Map(
    ciphers.map((cipher) => [String(valueAt(cipher, "Id")), cipher]),
  )
}
