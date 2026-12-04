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

/**
 * When the entry's password was set: Bitwarden dates a password only once it is changed, so one never
 * changed is as old as its item. The last edit date moves with any change, such as a new name.
 */
function passwordDateOf(entry: CrossVaultConflictEntry): number | undefined {
  return entry.passwordModified ?? entry.created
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

/** A login of the audit, with the fields every finding about it repeats. */
type AuditedLogin = Pick<
  SecurityAuditFinding,
  "vault" | "login" | "changePasswordUrl"
>

/** A login filed under its site and username, to find one account kept in several vaults. */
interface AccountEntry {
  site: string
  username: string
  entry: CrossVaultConflictEntry
  digest: string
}

/** What the audit gathers as it goes through the logins. */
interface AuditTally {
  weak: SecurityAuditFinding[]
  insecureHttp: SecurityAuditFinding[]
  /** Logins by a digest of their password, to find reused ones. */
  byPasswordDigest: Map<string, AuditedLogin[]>
  /** Logins by site and username, to find accounts kept in more than one vault. */
  byAccountKey: Map<string, AccountEntry[]>
  totalChecked: number
}

/** One login the audit checks, with its vault, item and raw cipher. */
interface LoginToAudit {
  vault: Vault
  item: LoginItem
  cipher: Record<string, unknown>
  audited: AuditedLogin
}

/** The password strength check, loaded on the first audit. */
type StrengthOf = (
  password: string,
  userInputs: readonly string[],
) => { score: StrengthScore }

function addToGroup<Value>(
  groups: Map<string, Value[]>,
  key: string,
  value: Value,
): void {
  const group = groups.get(key) ?? []
  group.push(value)
  groups.set(key, group)
}

function usesInsecureHttp(item: LoginItem): boolean {
  return item.uris.some(({ uri }) => isInsecureHttpUri(uri))
}

/** A finding when the password is weak, judged against the login's name, username and site. */
function weakFindingOf(
  login: LoginToAudit,
  password: string,
  strengthOf: StrengthOf,
): SecurityAuditFinding | null {
  const { item, audited } = login
  const { score } = strengthOf(password, [
    item.name,
    item.username,
    audited.login.host ?? "",
  ])
  return score <= 1 ? { ...audited, score } : null
}

async function passwordDigest(password: string): Promise<string> {
  return (await sha256(utf8(password))).toBase64()
}

/** The login filed under its site and username; null for a login without either. */
function accountEntryOf(
  login: LoginToAudit,
  digest: string,
): { key: string; account: AccountEntry } | null {
  const { vault, item, cipher, audited } = login
  const username = item.username.trim()
  const { host } = audited.login
  if (!host || !username) return null
  const site = siteDomainOf(host)
  const details = decryptDetails(cipher, vault.keys)
  return {
    key: `${site}\0${username.toLowerCase()}`,
    account: {
      site,
      username,
      digest,
      entry: {
        vault: audited.vault,
        login: audited.login,
        editable: isEditable(item, cipher),
        modified: details.modified,
        passwordModified: details.passwordModified,
        created: details.created,
      },
    },
  }
}

/**
 * Runs every check on one login and adds it to the tally. The password is decrypted and hashed
 * once, for the strength, reuse and cross-vault checks alike.
 */
async function auditLogin(
  tally: AuditTally,
  login: LoginToAudit,
  strengthOf: StrengthOf,
): Promise<void> {
  tally.totalChecked++
  if (usesInsecureHttp(login.item)) tally.insecureHttp.push(login.audited)
  const password = decryptPassword(login.cipher, login.vault.keys)
  if (!password) return
  const weak = weakFindingOf(login, password, strengthOf)
  if (weak) tally.weak.push(weak)
  const digest = await passwordDigest(password)
  addToGroup(tally.byPasswordDigest, digest, login.audited)
  const account = accountEntryOf(login, digest)
  if (account) addToGroup(tally.byAccountKey, account.key, account.account)
}

/** Every login whose password another login has too, with how many logins share it. */
function reusedFindings(
  byPasswordDigest: ReadonlyMap<string, readonly AuditedLogin[]>,
): SecurityAuditFinding[] {
  const reused: SecurityAuditFinding[] = []
  for (const group of byPasswordDigest.values()) {
    if (group.length < 2) continue
    for (const entry of group) {
      reused.push({ ...entry, reuseCount: group.length })
    }
  }
  return reused
}

/** Accounts kept in more than one vault: those whose passwords differ first, then by site. */
function crossVaultConflicts(
  byAccountKey: ReadonlyMap<string, readonly AccountEntry[]>,
): CrossVaultConflict[] {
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
          (passwordDateOf(right) ?? 0) - (passwordDateOf(left) ?? 0),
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
  return conflicts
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
  const tally: AuditTally = {
    weak: [],
    insecureHttp: [],
    byPasswordDigest: new Map(),
    byAccountKey: new Map(),
    totalChecked: 0,
  }
  for (const { info, vault } of vaults) {
    const cipherById = ciphersById(vault.ciphers)
    for (const item of vault.items) {
      if (item.reprompt) continue
      const cipher = cipherById.get(item.id)
      if (!cipher) continue
      const summary = summaryOf(item)
      const audited: AuditedLogin = {
        vault: info,
        login: summary,
        changePasswordUrl: changePasswordUrlFor(summary.host),
      }
      await auditLogin(
        tally,
        { vault, item, cipher, audited },
        evaluatePasswordStrength,
      )
    }
  }
  return {
    weak: tally.weak,
    reused: reusedFindings(tally.byPasswordDigest),
    insecureHttp: tally.insecureHttp,
    conflicts: crossVaultConflicts(tally.byAccountKey),
    totalChecked: tally.totalChecked,
  }
}

/** Indexes raw Bitwarden ciphers by their string `Id` for O(1) lookups. */
export function ciphersById(
  ciphers: readonly Record<string, unknown>[],
): Map<string, Record<string, unknown>> {
  return new Map(
    ciphers.map((cipher) => [String(valueAt(cipher, "Id")), cipher]),
  )
}
