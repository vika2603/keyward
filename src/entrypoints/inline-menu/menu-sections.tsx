import {
  FingerprintPatternIcon,
  KeyRoundIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldAlertIcon,
  XIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useId, useRef } from "react"
import type { FieldKind } from "@/background/api"
import { BusyButton } from "@/components/keyward/busy-button"
import { FADE_IN } from "@/components/keyward/loading"
import { LoginLabel, rowDetailClass } from "@/components/keyward/login-label"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { t } from "@/lib/i18n"
import type { PasskeyOption } from "@/lib/passkeys/types"
import { cn } from "@/lib/utils"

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
        "group/row flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-wait",
        compact ? "min-h-9" : "min-h-12",
        busy && "bg-muted",
      )}
    >
      {children}
    </button>
  )
}

/** The square behind a row's icon, the size of a site icon. */
export function IconTile({
  compact,
  children,
}: {
  compact: boolean
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg bg-muted group-hover/row:bg-background group-focus-visible/row:bg-background group-focus-visible/row:text-brand-ink",
        compact ? "size-6" : "size-8",
      )}
    >
      {children}
    </span>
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
    <div className="p-1">
      <MenuRow compact disabled={false} busy={false} onClick={onClick}>
        <PlusIcon className="size-4 shrink-0 text-brand-ink" />
        <span className="truncate text-sm">{t("overlay.menu.newLogin")}</span>
      </MenuRow>
    </div>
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
      className={cn("flex flex-col gap-2.5 p-3", FADE_IN)}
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
    <div className="border-b border-border/60 p-1.5">
      <InputGroup>
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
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
          className="text-sm [&::-webkit-search-cancel-button]:appearance-none"
        />
        {value && (
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="icon-xs"
              aria-label={t("overlay.menu.clearFilter")}
              title={t("overlay.menu.clearFilter")}
              onClick={() => {
                onChange("")
                input.current?.focus()
              }}
            >
              <XIcon />
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
    </div>
  )
}

/** Generated strong password suggestion row with a regenerate action button. */
export function PasswordSuggestionRow({
  suggestion,
  compact,
  disabled,
  busy,
  onFill,
  onRegenerate,
}: {
  suggestion: string
  compact: boolean
  disabled: boolean
  busy: boolean
  onFill: () => void
  onRegenerate: () => void
}) {
  return (
    <div className="flex items-center gap-0.5 p-1">
      <div className="min-w-0 flex-1">
        <MenuRow
          compact={compact}
          disabled={disabled}
          busy={busy}
          onClick={onFill}
        >
          <IconTile compact={compact}>
            <KeyRoundIcon className="size-4" />
          </IconTile>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium">
              {t("overlay.menu.suggest")}
            </span>
            {!compact && (
              <span
                className={cn("truncate font-mono text-xs", rowDetailClass)}
              >
                {suggestion}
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
        aria-label={t("overlay.menu.regenerate")}
        title={t("overlay.menu.regenerate")}
        onClick={onRegenerate}
        className="text-muted-foreground"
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
    <div className="flex flex-col gap-0.5 border-t p-1 first:border-t-0">
      {passkeys.map((option) => (
        <MenuRow
          key={`${option.vaultId}:${option.credentialId}`}
          compact={compact}
          disabled={disabled}
          busy={busyId === `passkey:${option.credentialId}`}
          onClick={() => onSignPasskey(option)}
        >
          <IconTile compact={compact}>
            <FingerprintPatternIcon className="size-4" />
          </IconTile>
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
        <IconTile compact={compact}>
          <FingerprintPatternIcon className="size-4" />
        </IconTile>
        <span className="truncate text-sm font-medium">
          {passkeys.length > 0
            ? t("overlay.menu.systemPasskey")
            : t("overlay.menu.passkey")}
        </span>
      </MenuRow>
    </div>
  )
}
