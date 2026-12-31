import { ChevronRightIcon, TimerIcon } from "lucide-react"
import type { FieldKind, VaultView } from "@/background/api"
import {
  BrandIcon,
  vaultHeading,
  vaultLabel,
} from "@/components/keyward/brand-icon"
import { connectTexts } from "@/components/keyward/connect-texts"
import { loadFailureMessage } from "@/components/keyward/errors"
import {
  LastUsedIcon,
  LoginLabel,
  rowDetailClass,
} from "@/components/keyward/login-label"
import { SiteIcon } from "@/components/keyward/site-icon"
import { t } from "@/lib/i18n"
import { waitsForUser } from "@/lib/offered-vaults"
import type { LoginSummary } from "@/lib/providers/types"
import { siteDomainOf } from "@/lib/site"
import { cn } from "@/lib/utils"
import { MenuRow, menuSectionDivider, RowIcon } from "./menu-sections"

/** Keep the saved host directly under the account even when the item has a custom name. */
function LoginChoice({
  login,
  compact,
}: {
  login: LoginSummary
  compact: boolean
}) {
  const { host, username } = login
  const lastUsed = !login.changing && (login.lastUsed || login.recent)
  if (login.nickname || login.changing)
    return (
      <LoginLabel
        primary={login.nickname || username}
        detail={
          login.changing ? t("assist.current", { name: username }) : username
        }
        compact={compact}
        lastUsed={lastUsed}
      />
    )
  const title = login.title.trim()
  const alias = host && title.toLowerCase() !== host.toLowerCase() ? title : ""
  const detail = host || title
  if (compact || !host) {
    return (
      <LoginLabel
        primary={username}
        detail={alias ? `${detail} · ${alias}` : detail}
        compact={compact}
        lastUsed={lastUsed}
      />
    )
  }
  const domain = siteDomainOf(host)
  const prefix = host.endsWith(`.${domain}`)
    ? host.slice(0, -domain.length - 1)
    : ""
  // On narrow menus the name shares the second line so the account gets the full width.
  return (
    <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_fit-content(40%)] items-center gap-y-0.5">
      <span className="col-span-2 flex min-w-0 items-center gap-1.5 min-[336px]:col-span-1">
        <span
          className="truncate text-sm font-medium"
          title={username || undefined}
        >
          {username || t("common.noUsername")}
        </span>
        {lastUsed && <LastUsedIcon />}
      </span>
      <span
        className={cn(
          "col-start-1 row-start-2 truncate text-xs",
          rowDetailClass,
        )}
        title={detail}
      >
        {prefix ? (
          <>
            <span className="font-semibold text-foreground">{prefix}</span>
            {host.slice(prefix.length)}
          </>
        ) : (
          detail
        )}
      </span>
      {alias && (
        <span
          className={cn(
            "col-start-2 row-start-2 ml-2 truncate text-xs",
            "min-[336px]:row-span-2 min-[336px]:row-start-1",
            rowDetailClass,
          )}
          title={alias}
        >
          {alias}
        </span>
      )}
    </span>
  )
}

/**
 * One vault's part of the menu: a row to connect it while it waits for the user, what keeps it
 * from listing logins, or its logins. The current sign-in takes precedence over an earlier fill.
 */
export function VaultSection(props: {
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
  /** Whether the vault was just connected and its logins are still loading. */
  refreshing: boolean
  viewOnly: boolean
  onChoose: (loginId: string) => void
  onConnect: () => void
}) {
  const { vault, headingId } = props
  if (waitsForUser(vault)) {
    return (
      <fieldset
        aria-label={vaultLabel(vault)}
        className={cn("min-w-0", menuSectionDivider)}
      >
        <ConnectRow
          vault={vault}
          disabled={props.disabled}
          loading={props.refreshing}
          onClick={props.onConnect}
        />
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
        className={cn(
          "flex min-w-0 items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-muted-foreground",
          menuSectionDivider,
        )}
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
      aria-labelledby={props.headed ? headingId : undefined}
      aria-label={props.headed ? undefined : vaultLabel(vault)}
      className={cn("min-w-0", menuSectionDivider)}
    >
      {props.headed && (
        <VaultHeading
          vault={vault}
          id={headingId}
          className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground"
        />
      )}
      {vault.logins.map((login) => (
        <MenuRow
          key={login.id}
          compact={props.compact}
          disabled={props.disabled}
          busy={props.busyId === login.id}
          login={{ vaultId: vault.id, loginId: login.id }}
          onClick={() => props.onChoose(login.id)}
        >
          <SiteIcon
            host={login.host}
            text={login.host || login.title}
            className={cn(
              "size-(--menu-icon)",
              props.compact ? "text-xs" : "text-[13px]",
            )}
          />
          {login.color && (
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: login.color }}
            />
          )}
          <LoginChoice login={login} compact={props.compact} />
          {props.viewOnly && (
            <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
          )}
          {props.kind === "code" && (
            <TimerIcon
              aria-label={t("overlay.menu.code")}
              className="size-4 shrink-0 text-muted-foreground"
            />
          )}
        </MenuRow>
      ))}
    </fieldset>
  )
}

/**
 * The row of a vault that needs the user before it lists logins. It keeps the full size whatever
 * the density, since it usually stands alone in the menu.
 */
function ConnectRow(props: {
  vault: VaultView
  disabled: boolean
  loading: boolean
  onClick: () => void
}) {
  const { title, details } = connectTexts(props.vault)
  const lines = props.loading ? [t("common.loading")] : details
  return (
    <MenuRow
      compact={false}
      disabled={props.disabled}
      busy={props.loading}
      onClick={props.onClick}
    >
      <RowIcon>
        <BrandIcon kind={props.vault.kind} />
      </RowIcon>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{title}</span>
        {lines.map((line) => (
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
function VaultHeading(props: {
  vault: VaultView
  id: string
  className: string
}) {
  return (
    <h2
      id={props.id}
      className={cn("flex items-center gap-1.5", props.className)}
    >
      <BrandIcon kind={props.vault.kind} className="size-3.5" />
      <span className="truncate" title={vaultLabel(props.vault)}>
        {vaultHeading(props.vault)}
      </span>
    </h2>
  )
}
