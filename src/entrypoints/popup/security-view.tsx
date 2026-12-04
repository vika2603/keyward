import {
  ArrowRightLeftIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  GlobeLockIcon,
  KeyRoundIcon,
  Repeat2Icon,
  ShieldAlertIcon,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { type CrossVaultConflict, callBackground } from "@/background/api"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { BusyButton } from "@/components/keyward/busy-button"
import { formatDate } from "@/components/keyward/format"
import { FADE_IN } from "@/components/keyward/loading"
import { rowDetailClass } from "@/components/keyward/login-label"
import { notify, notifyError } from "@/components/keyward/notify"
import { SiteIcon } from "@/components/keyward/site-icon"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useAction } from "@/hooks/use-action"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { t } from "@/lib/i18n"
import type { SecurityAuditFinding } from "@/lib/providers/bitwarden/bitwarden-provider"
import type { LoginSummary, VaultInfo } from "@/lib/providers/types"
import { cn } from "@/lib/utils"
import { BackHeader } from "./header"
import { closeIfPopup } from "./pop-out"

function FindingRow({
  finding,
  badge,
  onOpen,
}: {
  finding: SecurityAuditFinding
  badge?: string
  onOpen: (vault: VaultInfo, login: LoginSummary) => void
}) {
  const { busy: checking, run } = useAction()
  const [breachCount, setBreachCount] = useState<number | null>(null)

  const checkBreach = () =>
    run(async () => {
      const { count } = await callBackground("popup.checkBreach", {
        vaultId: finding.vault.id,
        loginId: finding.login.id,
      })
      setBreachCount(count)
      notify(
        count > 0
          ? t("popup.security.breachFound", { count })
          : t("popup.security.breachClear"),
      )
    })

  return (
    <div className="flex items-center gap-2 border-t px-2.5 py-2 first:border-t-0">
      <button
        type="button"
        onClick={() => onOpen(finding.vault, finding.login)}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <SiteIcon
          host={finding.login.host}
          text={finding.login.title || finding.login.username}
          className="size-7 shrink-0"
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">
            {finding.login.title || finding.login.username}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {finding.login.username || finding.login.host}
            {badge ? ` · ${badge}` : ""}
            {breachCount !== null &&
              ` · ${
                breachCount > 0
                  ? t("popup.security.breachShort", { count: breachCount })
                  : t("popup.security.breachSafeShort")
              }`}
          </span>
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-0.5">
        <BusyButton
          type="button"
          variant="ghost"
          size="icon-xs"
          busy={checking}
          icon={<ShieldAlertIcon />}
          aria-label={t("popup.security.checkBreach")}
          title={t("popup.security.checkBreach")}
          onClick={() => void checkBreach()}
        />
        {finding.changePasswordUrl && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("popup.security.changePassword")}
            title={t("popup.security.changePassword")}
            onClick={() => {
              if (!finding.changePasswordUrl) return
              void browser.tabs.create({ url: finding.changePasswordUrl })
              closeIfPopup()
            }}
          >
            <ExternalLinkIcon />
          </Button>
        )}
      </div>
    </div>
  )
}

function AuditSection({
  title,
  findings,
  badgeOf,
  onOpen,
}: {
  title: string
  findings: readonly SecurityAuditFinding[]
  badgeOf?: (finding: SecurityAuditFinding) => string
  onOpen: (vault: VaultInfo, login: LoginSummary) => void
}) {
  if (!findings.length) return null
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="px-1 text-xs font-medium text-muted-foreground">
        {title} ({findings.length})
      </h2>
      <div className="overflow-hidden rounded-xl border border-border/80 bg-card shadow-2xs">
        {findings.map((finding) => (
          <FindingRow
            key={`${finding.vault.id}:${finding.login.id}`}
            finding={finding}
            badge={badgeOf?.(finding)}
            onOpen={onOpen}
          />
        ))}
      </div>
    </section>
  )
}

const conflictKeyOf = (conflict: CrossVaultConflict) =>
  `${conflict.site}:${conflict.username}`

/** The names as one list, such as "A, B and C". */
function listOf(names: readonly string[]): string {
  const [first, ...rest] = names
  if (first === undefined) return ""
  const [second, ...more] = rest
  if (second === undefined) return first
  if (more.length === 0) return t("popup.security.vaultPair", { first, second })
  return t("popup.security.vaultListHead", { first, rest: listOf(rest) })
}

/** The vaults' names as one list, each vault once. */
function vaultListOf(vaults: readonly VaultInfo[]): string {
  const byId = new Map(vaults.map((vault) => [vault.id, vaultLabel(vault)]))
  return listOf([...byId.values()])
}

/**
 * Gives the newest entry's password to every other editable entry, another login in the newest's own
 * vault included. A target that fails leaves the rest to go on.
 */
async function syncNewestPassword(conflict: CrossVaultConflict): Promise<{
  synced: VaultInfo[]
  failures: unknown[]
}> {
  const [newest, ...older] = conflict.entries
  const synced: VaultInfo[] = []
  const failures: unknown[] = []
  if (!newest) return { synced, failures }
  for (const target of older) {
    if (!target.editable) continue
    try {
      await callBackground("popup.syncConflict", {
        sourceVaultId: newest.vault.id,
        sourceLoginId: newest.login.id,
        targetVaultId: target.vault.id,
        targetLoginId: target.login.id,
      })
      synced.push(target.vault)
    } catch (error) {
      failures.push(error)
    }
  }
  return { synced, failures }
}

function CrossVaultSection({
  conflicts,
  onOpen,
  onSynced,
}: {
  conflicts: readonly CrossVaultConflict[]
  onOpen: (vault: VaultInfo, login: LoginSummary) => void
  onSynced: () => void
}) {
  const { busy: syncing, run } = useAction()
  /** The conflict whose newer password is being synced, whose button shows the run. */
  const [syncingKey, setSyncingKey] = useState<string | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const syncButtons = useRef(new Map<string, HTMLButtonElement>())
  /**
   * After a sync, the conflicts listed after the synced one: once the list reloads without the
   * synced one's button, the first of them that still has a button takes the focus, or the heading.
   */
  const focusAfterSync = useRef<string[] | null>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: the reloaded list is drawn once `conflicts` changes.
  useEffect(() => {
    const following = focusAfterSync.current
    if (!following) return
    focusAfterSync.current = null
    const focusLost =
      document.activeElement === null ||
      document.activeElement === document.body
    if (!focusLost) return
    const nextButton = following
      .map((key) => syncButtons.current.get(key))
      .find((button) => button !== undefined)
    ;(nextButton ?? headingRef.current)?.focus()
  }, [conflicts])

  if (!conflicts.length) return null

  const syncNewer = (conflict: CrossVaultConflict, key: string) => {
    void run(async () => {
      setSyncingKey(key)
      try {
        const { synced, failures } = await syncNewestPassword(conflict)
        for (const failure of failures) notifyError(failure)
        if (!synced.length) return
        notify(
          t("popup.security.synced", { vault: vaultListOf(synced) }),
          "success",
        )
        const keys = conflicts.map(conflictKeyOf)
        focusAfterSync.current = keys.slice(keys.indexOf(key) + 1)
        onSynced()
      } finally {
        setSyncingKey(null)
      }
    })
  }

  return (
    <section className="flex flex-col gap-1.5">
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="px-1 text-xs font-medium text-muted-foreground outline-none"
      >
        {t("popup.security.conflicts")} ({conflicts.length})
      </h2>
      <div className="overflow-hidden rounded-xl border border-border/80 bg-card shadow-2xs">
        {conflicts.map((conflict) => {
          const key = conflictKeyOf(conflict)
          const canSync =
            conflict.kind === "mismatch" &&
            conflict.entries.slice(1).some((entry) => entry.editable)
          return (
            <div
              key={key}
              className="flex flex-col gap-2 border-t px-2.5 py-2.5 first:border-t-0"
            >
              <div className="flex items-center gap-2">
                <SiteIcon
                  host={conflict.site}
                  text={conflict.site}
                  className="size-6 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    {conflict.site}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {conflict.username}
                  </div>
                </div>
                <span
                  className={cn(
                    "shrink-0 rounded px-1.5 py-0.5 text-xs font-medium",
                    conflict.kind === "mismatch"
                      ? "bg-amber-500/15 text-amber-800 dark:text-amber-400"
                      : "bg-muted text-foreground/70",
                  )}
                >
                  {conflict.kind === "mismatch"
                    ? t("popup.security.mismatchBadge")
                    : t("popup.security.duplicateBadge")}
                </span>
              </div>
              <div className="flex flex-col gap-1 pl-8">
                {conflict.entries.map((entry) => {
                  // A password never changed is as old as its item; an older background sends no
                  // creation date.
                  const timestamp =
                    entry.passwordModified ?? entry.created ?? entry.modified
                  return (
                    <button
                      key={`${entry.vault.id}:${entry.login.id}`}
                      type="button"
                      onClick={() => onOpen(entry.vault, entry.login)}
                      className="group/row flex items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs transition-colors hover:bg-muted/70"
                    >
                      <BrandIcon
                        kind={entry.vault.kind}
                        className="size-3.5 shrink-0"
                      />
                      {/* The login's name tells the entries apart, so the vault's label truncates
                          first; the name's cap keeps part of the label in view. */}
                      <span className="flex min-w-0 flex-1 items-center gap-1.5">
                        <span className="max-w-[60%] min-w-0 truncate font-medium">
                          {entry.login.title}
                        </span>
                        <span
                          className={cn(
                            "min-w-0 flex-1 truncate",
                            rowDetailClass,
                          )}
                        >
                          {vaultLabel(entry.vault)}
                        </span>
                      </span>
                      {timestamp !== undefined && (
                        <span className={cn("shrink-0", rowDetailClass)}>
                          {formatDate(timestamp)}
                        </span>
                      )}
                    </button>
                  )
                })}
                {canSync && (
                  <div className="pt-0.5">
                    <BusyButton
                      ref={(button: HTMLButtonElement | null) => {
                        if (!button) return
                        syncButtons.current.set(key, button)
                        return () => {
                          syncButtons.current.delete(key)
                        }
                      }}
                      type="button"
                      size="xs"
                      variant="outline"
                      busy={syncingKey === key}
                      disabled={syncing}
                      icon={<ArrowRightLeftIcon />}
                      onClick={() => syncNewer(conflict, key)}
                    >
                      {t("popup.security.syncNewer")}
                    </BusyButton>
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** Local security checkup for weak, reused, HTTP, and cross-vault conflicting logins. */
export function SecurityView({
  onBack,
  onOpenLogin,
}: {
  onBack: () => void
  onOpenLogin: (vault: VaultInfo, login: LoginSummary) => void
}) {
  const {
    data: report,
    error,
    reload,
  } = useBackgroundQuery("popup.securityAudit", null, { onError: notifyError })

  const conflictCount = report?.conflicts?.length ?? 0
  const totalIssues = report
    ? report.weak.length +
      report.reused.length +
      report.insecureHttp.length +
      conflictCount
    : 0

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader
        focusTitle
        title={t("popup.security.title")}
        onBack={onBack}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-canvas p-3">
        {!report && !error && (
          <div role="status" className="flex flex-col gap-2">
            <span className="sr-only">{t("common.loading")}</span>
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-24 w-full rounded-xl" />
          </div>
        )}
        {report && (
          <div className={cn("flex flex-col gap-3", FADE_IN)}>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col items-center gap-0.5 rounded-xl border border-border/80 bg-card p-2.5 text-center shadow-2xs">
                <KeyRoundIcon className="size-4 text-muted-foreground" />
                <span className="text-base font-semibold tabular-nums">
                  {report.weak.length}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t("popup.security.weak")}
                </span>
              </div>
              <div className="flex flex-col items-center gap-0.5 rounded-xl border border-border/80 bg-card p-2.5 text-center shadow-2xs">
                <Repeat2Icon className="size-4 text-muted-foreground" />
                <span className="text-base font-semibold tabular-nums">
                  {report.reused.length}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t("popup.security.reused")}
                </span>
              </div>
              <div className="flex flex-col items-center gap-0.5 rounded-xl border border-border/80 bg-card p-2.5 text-center shadow-2xs">
                <GlobeLockIcon className="size-4 text-muted-foreground" />
                <span className="text-base font-semibold tabular-nums">
                  {report.insecureHttp.length}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t("popup.security.insecureHttp")}
                </span>
              </div>
              <div className="flex flex-col items-center gap-0.5 rounded-xl border border-border/80 bg-card p-2.5 text-center shadow-2xs">
                <ArrowRightLeftIcon className="size-4 text-muted-foreground" />
                <span className="text-base font-semibold tabular-nums">
                  {conflictCount}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t("popup.security.conflicts")}
                </span>
              </div>
            </div>
            <p className="px-1 text-xs text-muted-foreground">
              {t("popup.security.hibpHint")}
            </p>
            {totalIssues === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-border/80 bg-card px-4 py-6 text-center shadow-2xs">
                <CheckCircle2Icon className="size-7 text-emerald-600" />
                <p className="text-sm font-medium">
                  {t("popup.security.allClear")}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("popup.security.checkedCount", {
                    count: report.totalChecked,
                  })}
                </p>
              </div>
            ) : (
              <>
                <CrossVaultSection
                  conflicts={report.conflicts ?? []}
                  onOpen={onOpenLogin}
                  onSynced={reload}
                />
                <AuditSection
                  title={t("popup.security.weak")}
                  findings={report.weak}
                  onOpen={onOpenLogin}
                />
                <AuditSection
                  title={t("popup.security.reused")}
                  findings={report.reused}
                  badgeOf={(finding) =>
                    t("popup.security.reusedTimes", {
                      count: finding.reuseCount ?? 2,
                    })
                  }
                  onOpen={onOpenLogin}
                />
                <AuditSection
                  title={t("popup.security.insecureHttp")}
                  findings={report.insecureHttp}
                  onOpen={onOpenLogin}
                />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
