import {
  FingerprintPatternIcon,
  KeyRoundIcon,
  MailIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldAlertIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useId, useRef } from "react"
import type { FieldKind } from "@/background/api"
import { BusyButton } from "@/components/keyward/busy-button"
import { LoginLabel, rowDetailClass } from "@/components/keyward/login-label"
import { Button } from "@/components/ui/button"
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
export function MenuRow({
  compact,
  disabled,
  busy,
  loginId,
  onClick,
  children,
}: {
  compact: boolean
  /** Set while any row is busy, so that one fill runs at a time. */
  disabled: boolean
  /** Whether this row's fill is running. */
  busy: boolean
  /** The login the row fills, by which the menu finds the row again. */
  loginId?: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      data-login-id={loginId}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "group/row flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left outline-hidden hover:bg-accent focus-visible:bg-accent-pressed focus-visible:text-brand-ink focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-ink/25 disabled:cursor-wait",
        compact ? "min-h-9" : "min-h-12",
        busy && "bg-muted",
      )}
    >
      {children}
    </button>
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
      <ShieldAlertIcon className="size-3.5 shrink-0" />
      <span className="truncate">
        {t("overlay.menu.embeddedFrame", { host })}
      </span>
    </div>
  )
}

/** The row that opens a new login for the site when the vaults have none. */
export function NewLoginRow({ onClick }: { onClick: () => void }) {
  return (
    <MenuRow compact disabled={false} busy={false} onClick={onClick}>
      <PlusIcon className="size-4 shrink-0 text-brand-ink" />
      <span className="truncate text-sm">{t("overlay.menu.newLogin")}</span>
    </MenuRow>
  )
}

/**
 * Says the site has no logins or codes, and offers a new login for a login field while a vault is
 * open to keep it.
 */
export function EmptyMenu({
  kind,
  host,
  canAddLogin,
  onNewLogin,
}: {
  kind: FieldKind
  host: string
  canAddLogin: boolean
  onNewLogin: () => void
}) {
  if (kind === "code")
    return <MenuMessage>{t("overlay.menu.noCodes", { host })}</MenuMessage>
  return (
    <>
      <MenuMessage>{t("overlay.menu.noLogins", { host })}</MenuMessage>
      {canAddLogin && <NewLoginRow onClick={onNewLogin} />}
    </>
  )
}

/**
 * Confirmation card shown before filling an HTTPS-saved login onto an unencrypted HTTP page. It
 * takes the focus on Cancel, the choice that fills nothing.
 */
export function InsecureHttpConfirm({
  host,
  filling,
  onCancel,
  onConfirm,
}: {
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
        <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p id={titleId} className="text-sm font-medium">
            {t("overlay.menu.insecureHttpTitle")}
          </p>
          <p id={bodyId} className="text-xs text-muted-foreground">
            {t("overlay.menu.insecureHttpBody", { host })}
          </p>
        </div>
      </div>
      <div className="flex justify-end gap-1.5">
        <Button
          ref={cancel}
          variant="outline"
          size="sm"
          disabled={filling}
          onClick={onCancel}
        >
          {t("overlay.menu.cancel")}
        </Button>
        <BusyButton size="sm" busy={filling} onClick={onConfirm}>
          {t("overlay.menu.fillAnyway")}
        </BusyButton>
      </div>
    </div>
  )
}

/**
 * The menu's own filter, above the rows. Escape clears it before it closes the menu, the arrow down
 * key moves to the first matching login and Enter chooses it.
 */
export function MenuFilterBar({
  value,
  onChange,
  onFocusFirstRow,
  onChooseFirstRow,
}: {
  value: string
  onChange: (next: string) => void
  onFocusFirstRow: () => void
  onChooseFirstRow: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="flex items-center border-b pr-1 focus-within:border-brand-ink">
      <label className="flex min-w-0 flex-1 items-center gap-2 pl-3">
        <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={input}
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            // While an input method composes text, Enter, Escape and the arrows belong to it.
            if (event.nativeEvent.isComposing) return
            if (event.key === "Escape" && value) {
              event.preventDefault()
              event.stopPropagation()
              onChange("")
            } else if (event.key === "ArrowDown") {
              event.preventDefault()
              event.stopPropagation()
              onFocusFirstRow()
            } else if (event.key === "Enter") {
              event.preventDefault()
              onChooseFirstRow()
            }
          }}
          placeholder={t("overlay.menu.filterPlaceholder")}
          aria-label={t("overlay.menu.filterPlaceholder")}
          autoComplete="off"
          spellCheck={false}
          className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-hidden placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:appearance-none"
        />
      </label>
      {value && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("overlay.menu.clearFilter")}
          title={t("overlay.menu.clearFilter")}
          onClick={() => {
            onChange("")
            input.current?.focus()
          }}
        >
          <XIcon />
        </Button>
      )}
    </div>
  )
}

/** Generated suggestion row with a regenerate action button. */
export function GeneratorSuggestionRow({
  field,
  suggestion,
  sitePassword,
  reuse,
  reveal,
  compact,
  disabled,
  busy,
  onFill,
  onRegenerate,
}: {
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
  let label = t("overlay.menu.suggest")
  let Icon = KeyRoundIcon
  let refresh = t("overlay.menu.regenerate")
  if (field === "username") {
    Icon = UserRoundIcon
    label = t("overlay.menu.randomName")
    refresh = t("overlay.menu.regenerateName")
  } else if (field === "email") {
    Icon = MailIcon
    label = t("overlay.menu.emailAlias")
    refresh = t("overlay.menu.regenerateEmail")
  } else if (reuse) label = t("overlay.menu.reuse")
  else if (sitePassword)
    label = t("overlay.menu.suggestSite", { length: [...suggestion].length })
  return (
    <div className="flex items-center gap-1">
      <div className="min-w-0 flex-1">
        <MenuRow
          compact={compact}
          disabled={disabled}
          busy={busy}
          onClick={onFill}
        >
          <Icon className="size-4 shrink-0" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span
              className={field && compact ? "sr-only" : "text-sm font-medium"}
            >
              {label}
            </span>
            {(!compact || field) && !reuse && (
              <span
                className={cn(
                  "font-mono",
                  field === "email"
                    ? "wrap-anywhere whitespace-normal"
                    : "truncate",
                  compact ? "text-sm" : ["text-xs", rowDetailClass],
                )}
              >
                {reveal ? suggestion : "••••••••"}
              </span>
            )}
          </span>
        </MenuRow>
      </div>
      <Button
        variant="ghost"
        size="icon"
        role="menuitem"
        tabIndex={-1}
        disabled={disabled}
        aria-label={refresh}
        title={refresh}
        onClick={onRegenerate}
        className="text-muted-foreground hover:bg-accent hover:text-brand-ink focus-visible:bg-accent-pressed focus-visible:text-brand-ink"
      >
        <RefreshCwIcon />
      </Button>
    </div>
  )
}

/** Matching Bitwarden passkeys and native system / Apple Passwords passkey fallback row. */
export function PasskeyMenuSection({
  passkeys,
  compact,
  disabled,
  busyId,
  nativeBusy,
  onSignPasskey,
  onUseNative,
}: {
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
      {passkeys.map((option) => (
        <MenuRow
          key={`${option.vaultId}:${option.credentialId}`}
          compact={compact}
          disabled={disabled}
          busy={busyId === `passkey:${option.credentialId}`}
          onClick={() => onSignPasskey(option)}
        >
          <FingerprintPatternIcon className="size-4 shrink-0" />
          <LoginLabel
            primary={
              option.userName || option.userDisplayName || option.itemName
            }
            detail={t("overlay.menu.passkeyFromVault", {
              vault: option.vaultName,
            })}
            compact={compact}
          />
        </MenuRow>
      ))}
      <MenuRow
        compact={compact}
        disabled={disabled}
        busy={nativeBusy}
        onClick={onUseNative}
      >
        <FingerprintPatternIcon className="size-4 shrink-0" />
        <span className="truncate text-sm font-medium">
          {passkeys.length > 0
            ? t("overlay.menu.systemPasskey")
            : t("overlay.menu.passkey")}
        </span>
      </MenuRow>
    </div>
  )
}
