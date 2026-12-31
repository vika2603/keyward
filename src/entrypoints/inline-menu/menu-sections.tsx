import * as Icons from "lucide-react"
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useId,
  useRef,
} from "react"
import type { FieldKind } from "@/background/api"
import type { LoginRef } from "@/background/recent-usernames"
import { LoginLabel, rowDetailClass } from "@/components/keyward/login-label"
import { BusyButton, Button, ToolButton } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import type { PasskeyOption } from "@/lib/passkeys/types"
import { cn } from "@/lib/utils"

/** Leave the same space on either side of a divider as around the menu's rows. */
export const menuSectionDivider =
  "not-first:mt-1.5 not-first:border-t not-first:pt-1.5"

/**
 * A row that fills something into the page: a login, the suggested password or a passkey. The
 * menu's keyboard moves between its items by their `menuitem` role, so they take no Tab stops.
 */
export function MenuRow(props: {
  compact?: boolean
  /** Set while any row is busy, so that one fill runs at a time. */
  disabled?: boolean
  /** Whether this row's fill is running. */
  busy?: boolean
  /** The login the row fills, by which the menu finds the row again. */
  login?: LoginRef
  onClick: () => void
  children: ReactNode
}) {
  const { compact = false, disabled = false, busy = false } = props
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      data-vault-id={props.login?.vaultId}
      data-login-id={props.login?.loginId}
      disabled={disabled}
      onClick={props.onClick}
      className={cn(
        "group/row flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left outline-hidden hover:bg-accent focus-visible:bg-accent-pressed focus-visible:text-brand-ink focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-ink/25 disabled:cursor-wait",
        compact ? "min-h-9" : "min-h-12",
        busy && "bg-muted",
      )}
    >
      {props.children}
    </button>
  )
}

/** An icon centered in the column of the logins' site icons, so the text of every row lines up. */
export function RowIcon({ children }: { children?: ReactNode }) {
  return (
    <span className="flex w-(--menu-icon) shrink-0 justify-center [&_svg]:size-4 [&_svg]:shrink-0">
      {children}
    </span>
  )
}

/** A row that ends in a button of its own, highlighted as one. */
export function RowWithAction(props: {
  action: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex items-center rounded-md pr-0.5 hover:bg-accent has-focus-visible:bg-accent">
      <div className="min-w-0 flex-1">{props.children}</div>
      {props.action}
    </div>
  )
}

/** The look of a button at the end of a row, on the row's own highlight. */
const rowActionClass =
  "text-muted-foreground hover:bg-accent-pressed hover:text-brand-ink focus-visible:bg-accent-pressed focus-visible:text-brand-ink"

/** The button at the end of a row; the menu's keyboard moves to it as to a row. */
export function RowAction({
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "className"> & { className?: string }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      role="menuitem"
      tabIndex={-1}
      className={cn(rowActionClass, className)}
      {...props}
    />
  )
}

/** A line of text in place of rows, such as why the menu lists nothing. */
export function MenuMessage({ children }: { children: ReactNode }) {
  return <p className="px-3 py-3 text-sm text-muted-foreground">{children}</p>
}

/** Says that the field sits in a frame of another site than the page's; nothing without one. */
export function EmbeddedFrameNotice({ host }: { host: string | undefined }) {
  if (!host) return null
  return (
    <div className="flex items-center gap-1.5 border-b border-border/60 px-3 py-1.5 text-xs text-muted-foreground">
      <Icons.ShieldAlert className="size-3.5 shrink-0" />
      <span className="truncate">
        {t("overlay.menu.embeddedFrame", { host })}
      </span>
    </div>
  )
}

/** The row that opens a new login for the site when the vaults have none. */
function NewLoginRow({ onClick }: { onClick: () => void }) {
  return (
    <MenuRow compact onClick={onClick}>
      <RowIcon>
        <Icons.Plus className="text-brand-ink" />
      </RowIcon>
      <span className="truncate text-sm">{t("overlay.menu.newLogin")}</span>
    </MenuRow>
  )
}

/**
 * Says the site has no logins or codes, and offers a new login for a login field while a vault is
 * open to keep it.
 */
export function EmptyMenu(props: {
  kind: FieldKind
  host: string
  canAddLogin: boolean
  onNewLogin: () => void
}) {
  if (props.kind === "code")
    return (
      <MenuMessage>
        {t("overlay.menu.noCodes", { host: props.host })}
      </MenuMessage>
    )
  return (
    <>
      <MenuMessage>
        {t("overlay.menu.noLogins", { host: props.host })}
      </MenuMessage>
      {props.canAddLogin && <NewLoginRow onClick={props.onNewLogin} />}
    </>
  )
}

/**
 * Confirmation card shown before filling an HTTPS-saved login onto an unencrypted HTTP page. It
 * takes the focus on Cancel, the choice that fills nothing.
 */
export function InsecureHttpConfirm(props: {
  host: string
  /** The confirmed fill runs; Fill anyway shows it and keeps the focus meanwhile. */
  filling: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const titleId = useId()
  const bodyId = useId()
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => cancel.current?.focus(), [])
  return (
    <div
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      className="flex flex-col gap-2.5 p-3"
    >
      <div className="flex items-start gap-2">
        <Icons.ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p id={titleId} className="text-sm font-medium">
            {t("overlay.menu.insecureHttpTitle")}
          </p>
          <p id={bodyId} className="text-xs text-muted-foreground">
            {t("overlay.menu.insecureHttpBody", { host: props.host })}
          </p>
        </div>
      </div>
      <div className="flex justify-end gap-1.5">
        <Button
          ref={cancel}
          variant="outline"
          size="sm"
          disabled={props.filling}
          onClick={props.onCancel}
        >
          {t("overlay.menu.cancel")}
        </Button>
        <BusyButton size="sm" busy={props.filling} onClick={props.onConfirm}>
          {t("overlay.menu.fillAnyway")}
        </BusyButton>
      </div>
    </div>
  )
}

/**
 * The menu's own filter, above the rows. Escape clears it before it closes the menu, the arrow down
 * key moves to the likeliest of the matching logins, else the first, and Enter chooses it.
 */
export function MenuFilterBar(props: {
  value: string
  onChange: (next: string) => void
  onFocusRow: () => void
  onChooseRow: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="flex items-center border-b pr-1 focus-within:border-brand-ink">
      <label className="flex min-w-0 flex-1 items-center gap-2 pl-3">
        <Icons.Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={input}
          type="search"
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
          onKeyDown={(event) => {
            // While an input method composes text, Enter, Escape and the arrows belong to it.
            if (event.nativeEvent.isComposing) return
            if (event.key === "Escape" && props.value) {
              event.preventDefault()
              event.stopPropagation()
              props.onChange("")
            } else if (event.key === "ArrowDown") {
              event.preventDefault()
              event.stopPropagation()
              props.onFocusRow()
            } else if (event.key === "Enter") {
              event.preventDefault()
              props.onChooseRow()
            }
          }}
          placeholder={t("overlay.menu.filterPlaceholder")}
          aria-label={t("overlay.menu.filterPlaceholder")}
          autoComplete="off"
          spellCheck={false}
          className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-hidden placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:appearance-none"
        />
      </label>
      {props.value && (
        <ToolButton
          actionLabel={t("overlay.menu.clearFilter")}
          onClick={() => {
            props.onChange("")
            input.current?.focus()
          }}
        >
          <Icons.X />
        </ToolButton>
      )}
    </div>
  )
}

/** Generated suggestion row with a regenerate action button. */
export function GeneratorSuggestionRow(props: {
  field?: "email" | "username"
  suggestion: string
  sitePassword: boolean
  reuse: boolean
  reveal: boolean
  compact: boolean
  disabled: boolean
  busy: boolean
  onFill: () => void
  onRegenerate: () => void
}) {
  const { field } = props
  let label = t("overlay.menu.suggest")
  let Icon = Icons.KeyRound
  let refresh = t("overlay.menu.regenerate")
  if (field === "username") {
    Icon = Icons.UserRound
    label = t("overlay.menu.randomName")
    refresh = t("overlay.menu.regenerateName")
  } else if (field === "email") {
    Icon = Icons.Mail
    label = t("overlay.menu.emailAlias")
    refresh = t("overlay.menu.regenerateEmail")
  } else if (props.reuse) label = t("overlay.menu.reuse")
  else if (props.sitePassword)
    label = t("overlay.menu.suggestSite", {
      length: [...props.suggestion].length,
    })
  return (
    <RowWithAction
      action={
        <RowAction
          disabled={props.disabled}
          aria-label={refresh}
          title={refresh}
          onClick={props.onRegenerate}
        >
          <Icons.RefreshCw />
        </RowAction>
      }
    >
      <MenuRow
        compact={props.compact}
        disabled={props.disabled}
        busy={props.busy}
        onClick={props.onFill}
      >
        <RowIcon>
          <Icon />
        </RowIcon>
        <span className="flex min-w-0 flex-1 flex-col">
          <span
            className={
              field && props.compact ? "sr-only" : "text-sm font-medium"
            }
          >
            {label}
          </span>
          {(!props.compact || field) && !props.reuse && (
            <span
              className={cn(
                "font-mono",
                field === "email"
                  ? "wrap-anywhere whitespace-normal"
                  : "truncate",
                props.compact ? "text-sm" : ["text-xs", rowDetailClass],
              )}
            >
              {props.reveal ? props.suggestion : "••••••••"}
            </span>
          )}
        </span>
      </MenuRow>
    </RowWithAction>
  )
}

/** Matching Bitwarden passkeys and native system / Apple Passwords passkey fallback row. */
export function PasskeyMenuSection(props: {
  passkeys: readonly PasskeyOption[]
  compact: boolean
  disabled: boolean
  busyId: string | null
  nativeBusy: boolean
  onSignPasskey: (option: PasskeyOption) => void
  onUseNative: () => void
}) {
  return (
    <div className={cn("flex flex-col", menuSectionDivider)}>
      {props.passkeys.map((option) => (
        <MenuRow
          key={`${option.vaultId}:${option.credentialId}`}
          compact={props.compact}
          disabled={props.disabled}
          busy={props.busyId === `passkey:${option.credentialId}`}
          onClick={() => props.onSignPasskey(option)}
        >
          <RowIcon>
            <Icons.FingerprintPattern />
          </RowIcon>
          <LoginLabel
            primary={
              option.userName || option.userDisplayName || option.itemName
            }
            detail={t("overlay.menu.passkeyFromVault", {
              vault: option.vaultName,
            })}
            compact={props.compact}
          />
        </MenuRow>
      ))}
      <MenuRow
        compact={props.compact}
        disabled={props.disabled}
        busy={props.nativeBusy}
        onClick={props.onUseNative}
      >
        <RowIcon>
          <Icons.FingerprintPattern />
        </RowIcon>
        <span className="truncate text-sm font-medium">
          {props.passkeys.length > 0
            ? t("overlay.menu.systemPasskey")
            : t("overlay.menu.passkey")}
        </span>
      </MenuRow>
    </div>
  )
}
