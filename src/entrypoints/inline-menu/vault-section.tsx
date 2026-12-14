import { ChevronRightIcon, TimerIcon } from "lucide-react"
import type { FieldKind, VaultView } from "@/background/api"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { connectTexts } from "@/components/keyward/connect-texts"
import { loadFailureMessage } from "@/components/keyward/errors"
import { LoginLabel, rowDetailClass } from "@/components/keyward/login-label"
import { SiteIcon } from "@/components/keyward/site-icon"
import { t } from "@/lib/i18n"
import { waitsForUser } from "@/lib/offered-vaults"
import { cn } from "@/lib/utils"
import { IconTile, MenuRow } from "./menu-sections"

/**
 * One vault's part of the menu: a row to connect it while it waits for the user, what keeps it
 * from listing logins, or its logins. Only the login the tab used moments ago reads as just used.
 */
export function VaultSection({
  vault,
  kind,
  headed,
  headingId,
  compact,
  busyId,
  disabled,
  onFill,
  onConnect,
}: {
  vault: VaultView
  kind: FieldKind
  /** Whether the vault's name heads its logins; a lone list of logins needs none. */
  headed: boolean
  headingId: string
  compact: boolean
  /** The row whose fill is running. */
  busyId: string | null
  /**
   * Whether the rows wait for the fill that is running. They do not while a Passwords code waits
   * for Touch ID: a prompt the user dismissed leaves the fill waiting, and picking a login again
   * asks again.
   */
  disabled: boolean
  onFill: (loginId: string) => void
  onConnect: () => void
}) {
  if (waitsForUser(vault)) {
    return (
      <fieldset aria-label={vaultLabel(vault)} className="min-w-0 p-1">
        <ConnectRow vault={vault} disabled={disabled} onClick={onConnect} />
      </fieldset>
    )
  }
  if (vault.status !== "ready" || vault.error) {
    const errorId = `${headingId}-error`
    const failure = loadFailureMessage(vault.errorCode)
    // Without a code that says why, the state shown, such as "Couldn't load", describes the error.
    const stateDescribesError = Boolean(vault.error) && failure === null
    return (
      <fieldset
        aria-labelledby={headingId}
        aria-describedby={vault.error ? errorId : undefined}
        className="flex min-w-0 items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-muted-foreground first:pt-2"
      >
        <VaultHeading vault={vault} id={headingId} className="min-w-0 flex-1" />
        <span id={stateDescribesError ? errorId : undefined} className="py-1.5">
          {vault.status === "ready"
            ? t("vault.failed")
            : t("vault.unavailable")}
        </span>
        {vault.error && failure !== null && (
          <span id={errorId} className="sr-only">
            {failure}
          </span>
        )}
      </fieldset>
    )
  }
  return (
    <fieldset
      aria-labelledby={headed ? headingId : undefined}
      aria-label={headed ? undefined : vaultLabel(vault)}
      className="min-w-0"
    >
      {headed && (
        <VaultHeading
          vault={vault}
          id={headingId}
          className="px-3 pt-2.5 pb-0.5 text-xs font-medium text-muted-foreground"
        />
      )}
      <div className="flex flex-col gap-0.5 p-1">
        {vault.logins.map((login) => (
          <MenuRow
            key={login.id}
            compact={compact}
            disabled={disabled}
            busy={busyId === login.id}
            loginId={login.id}
            onClick={() => onFill(login.id)}
          >
            <SiteIcon
              host={login.host}
              text={login.title}
              className={cn(
                "group-hover/row:bg-background group-focus-visible/row:bg-background group-focus-visible/row:text-brand-ink",
                compact && "size-6",
              )}
            />
            <LoginLabel
              primary={login.username}
              detail={
                login.recent
                  ? t("overlay.menu.recent", { site: login.title })
                  : login.title
              }
              compact={compact}
            />
            {kind === "code" && (
              <TimerIcon
                aria-label={t("overlay.menu.code")}
                className="size-4 shrink-0 text-muted-foreground"
              />
            )}
          </MenuRow>
        ))}
      </div>
    </fieldset>
  )
}

/**
 * The row of a vault that needs the user before it lists logins. It keeps the full size whatever
 * the density, since it usually stands alone in the menu.
 */
function ConnectRow({
  vault,
  disabled,
  onClick,
}: {
  vault: VaultView
  disabled: boolean
  onClick: () => void
}) {
  const { title, details } = connectTexts(vault)
  return (
    <MenuRow compact={false} disabled={disabled} busy={false} onClick={onClick}>
      <IconTile compact={false}>
        <BrandIcon kind={vault.kind} className="size-4" />
      </IconTile>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{title}</span>
        {details.map((line) => (
          <span key={line} className={cn("truncate text-xs", rowDetailClass)}>
            {line}
          </span>
        ))}
      </span>
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
    </MenuRow>
  )
}

/**
 * A vault's name and brand, above its logins or beside what the vault needs. It names the vault's
 * group of rows; a menu holds only rows and groups, so controls stay outside the heading.
 */
function VaultHeading({
  vault,
  id,
  className,
}: {
  vault: VaultView
  id: string
  className: string
}) {
  return (
    <h2 id={id} className={cn("flex items-center gap-1.5", className)}>
      <BrandIcon kind={vault.kind} className="size-3.5" />
      <span className="truncate">{vaultLabel(vault)}</span>
    </h2>
  )
}
