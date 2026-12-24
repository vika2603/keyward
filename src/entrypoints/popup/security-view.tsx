import {
  ArrowRightLeftIcon,
  CheckCircle2Icon,
  EllipsisIcon,
  ExternalLinkIcon,
  ShieldAlertIcon,
} from "lucide-react"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { type CrossVaultConflict, callBackground } from "@/background/api"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { BusyButton } from "@/components/keyward/busy-button"
import { formatDate } from "@/components/keyward/format"
import { rowDetailClass } from "@/components/keyward/login-label"
import { notify, notifyError } from "@/components/keyward/notify"
import { SiteIcon } from "@/components/keyward/site-icon"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { useAction } from "@/hooks/use-action"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { t } from "@/lib/i18n"
import type {
  SecurityAuditFinding,
  SecurityAuditReport,
} from "@/lib/providers/audit"
import type { LoginSummary, VaultInfo } from "@/lib/providers/types"
import { cn } from "@/lib/utils"
import { BackHeader } from "./header"
import { closeIfPopup } from "./pop-out"
import { RetryLoad } from "./retry-load"
import { useDraftLock } from "./use-draft-lock"
import type { CheckupFilter, CheckupPosition } from "./views"

const findingKey = (vault: VaultInfo, login: LoginSummary, conflict = false) =>
  JSON.stringify([vault.id, login.id, conflict])

function FindingRow({
  finding,
  reasons,
  showVault,
  onOpen,
}: {
  finding: SecurityAuditFinding
  reasons: string
  showVault: boolean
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
    <div className="flex items-center gap-2 rounded-lg py-2.5 pr-0.5 pl-2 hover:bg-accent focus-within:bg-accent has-[[data-finding]:focus-visible]:bg-accent-pressed has-[[data-finding]:focus-visible]:ring-1 has-[[data-finding]:focus-visible]:ring-inset has-[[data-finding]:focus-visible]:ring-brand-ink/25">
      <button
        type="button"
        data-finding={findingKey(finding.vault, finding.login)}
        onClick={() => onOpen(finding.vault, finding.login)}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none"
      >
        <SiteIcon
          host={finding.login.host}
          text={finding.login.title || finding.login.username}
          className="size-7 shrink-0"
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">
            {finding.login.title ||
              finding.login.username ||
              finding.login.host}
          </span>
          <span
            className="truncate text-xs text-muted-foreground"
            title={showVault ? vaultLabel(finding.vault) : undefined}
          >
            {[
              (finding.login.title && finding.login.username) ||
                finding.login.host,
              showVault && vaultLabel(finding.vault),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <span className="text-xs font-medium text-brand-ink">
            {reasons}
            {breachCount !== null &&
              ` · ${
                breachCount > 0
                  ? t("popup.security.breachShort", { count: breachCount })
                  : t("popup.security.breachSafeShort")
              }`}
          </span>
        </span>
      </button>
      <DropdownMenu disabled={checking}>
        <DropdownMenuTrigger
          aria-label={t("popup.detail.more")}
          title={t("popup.detail.more")}
          render={
            <BusyButton
              variant="ghost"
              size="icon"
              busy={checking}
              icon={<EllipsisIcon />}
              className="text-muted-foreground hover:text-foreground"
            />
          }
        />
        <DropdownMenuContent align="end" className="w-auto max-w-72">
          {finding.changePasswordUrl && (
            <DropdownMenuItem
              onClick={() => {
                if (!finding.changePasswordUrl) return
                const host = finding.login.host
                if (host)
                  void callBackground("popup.changePassword", {
                    host,
                    vaultId: finding.vault.id,
                    loginId: finding.login.id,
                  }).then(() => closeIfPopup(), notifyError)
              }}
            >
              <ExternalLinkIcon />
              {t("popup.security.changePassword")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            className="items-start"
            onClick={() => void checkBreach()}
          >
            <ShieldAlertIcon className="mt-0.5" />
            <span className="flex flex-col gap-0.5">
              {t("popup.security.checkBreach")}
              <span className="text-xs text-muted-foreground">
                {t("popup.security.hibpHint")}
              </span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

const ISSUE_TYPES = ["weak", "reused", "insecureHttp"] as const

// Combine findings by vault and item, never by username or domain. Cross-vault
// comparisons stay separate because their actions affect more than one item.
function auditRows(report: SecurityAuditReport) {
  const rows = new Map<
    string,
    { finding: SecurityAuditFinding; reasons: Map<CheckupFilter, string> }
  >()
  for (const kind of ISSUE_TYPES) {
    for (const finding of report[kind]) {
      const id = findingKey(finding.vault, finding.login)
      const row = rows.get(id) ?? {
        finding,
        reasons: new Map<CheckupFilter, string>(),
      }
      row.reasons.set(
        kind,
        kind === "reused"
          ? t("popup.security.reusedTimes", { count: finding.reuseCount ?? 2 })
          : t(`popup.security.${kind}`),
      )
      rows.set(id, row)
    }
  }
  return [...rows]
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
    <section>
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="mb-1 px-2 text-sm font-semibold outline-none"
      >
        {t("popup.security.conflicts")} ({conflicts.length})
      </h2>
      {conflicts.map((conflict) => {
        const key = conflictKeyOf(conflict)
        const canSync =
          conflict.kind === "mismatch" &&
          conflict.entries.slice(1).some((entry) => entry.editable)
        return (
          <div key={key} className="flex flex-col gap-2 py-2.5">
            <div className="flex items-center gap-2.5 px-2">
              <SiteIcon
                host={conflict.site}
                text={conflict.site}
                className="size-7 shrink-0"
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
            <div className="flex flex-col gap-1 pr-0.5 pl-10">
              {conflict.entries.map((entry) => {
                // A password never changed is as old as its item; an older background sends no
                // creation date.
                const timestamp =
                  entry.passwordModified ?? entry.created ?? entry.modified
                return (
                  <button
                    key={`${entry.vault.id}:${entry.login.id}`}
                    type="button"
                    data-finding={findingKey(entry.vault, entry.login, true)}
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
                <div className="pt-0.5 pl-1.5">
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
    </section>
  )
}

/** Local security checkup for weak, reused, HTTP, and cross-vault conflicting logins. */
export function SecurityView({
  onBack,
  onOpenLogin,
  position,
}: {
  onBack: () => void
  position?: CheckupPosition
  onOpenLogin: (
    vault: VaultInfo,
    login: LoginSummary,
    position: CheckupPosition,
  ) => void
}) {
  const {
    data: report,
    error,
    reload,
  } = useBackgroundQuery("popup.securityAudit", null, { onError: notifyError })

  // The report can combine logins from several accounts. Drop it on any vault lock.
  useDraftLock(null, onBack)

  const [choice, setChoice] = useState<CheckupFilter>(position?.filter ?? "all")
  const list = useRef<HTMLDivElement>(null)
  const restore = useRef(position)
  const rows = useMemo(() => (report ? auditRows(report) : []), [report])
  const showVault =
    new Set(rows.map(([, row]) => row.finding.vault.id)).size > 1
  const filters = ([...ISSUE_TYPES, "conflicts"] as const).filter(
    (kind) => report?.[kind]?.length,
  )
  const selected = choice !== "all" && report?.[choice]?.length ? choice : "all"
  useLayoutEffect(() => {
    if (!report || !restore.current || !list.current) return
    const { scrollTop, focusKey } = restore.current
    restore.current = undefined
    list.current.scrollTop = scrollTop
    // Don't steal focus from someone who tabbed away while the audit ran.
    if (focusKey && document.activeElement?.tagName === "H1") {
      list.current
        .querySelector<HTMLButtonElement>(
          `[data-finding="${CSS.escape(focusKey)}"]`,
        )
        ?.focus({ preventScroll: true })
    }
  }, [report])
  const open = (vault: VaultInfo, login: LoginSummary, conflict = false) =>
    onOpenLogin(vault, login, {
      filter: selected,
      focusKey: findingKey(vault, login, conflict),
      scrollTop: list.current?.scrollTop ?? 0,
    })
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader
        focusTitle
        title={t("popup.security.title")}
        onBack={onBack}
      />
      {report && filters.length > 1 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1 px-4 pt-3">
          {(["all", ...filters] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={selected === kind}
              className="flex h-8 items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent aria-pressed:text-accent-foreground"
              onClick={() => {
                setChoice(kind)
                if (list.current) list.current.scrollTop = 0
              }}
            >
              {kind === "all"
                ? t("popup.main.all")
                : t(`popup.security.${kind}`)}
              {kind !== "all" && (
                <span className="tabular-nums">{report[kind].length}</span>
              )}
            </button>
          ))}
        </div>
      )}
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {!report && !!error && <RetryLoad onRetry={reload} />}
        {!report && !error && (
          <div role="status" className="flex flex-col gap-2">
            <span className="sr-only">{t("common.loading")}</span>
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-24 w-full rounded-xl" />
          </div>
        )}
        {report && (
          <div className="flex flex-col gap-3">
            {filters.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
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
                {report.conflicts?.length > 0 && (
                  <div hidden={selected !== "all" && selected !== "conflicts"}>
                    <CrossVaultSection
                      conflicts={report.conflicts}
                      onOpen={(vault, login) => open(vault, login, true)}
                      onSynced={reload}
                    />
                  </div>
                )}
                {rows.length > 0 && (
                  <div hidden={selected === "conflicts"}>
                    {rows.map(([key, { finding, reasons }]) => (
                      <div
                        key={key}
                        hidden={selected !== "all" && !reasons.has(selected)}
                      >
                        <FindingRow
                          finding={finding}
                          reasons={[...reasons.values()].join(" · ")}
                          showVault={showVault}
                          onOpen={open}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
