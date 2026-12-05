import {
  ArchiveRestoreIcon,
  CheckIcon,
  CopyIcon,
  KeyRoundIcon,
  TimerIcon,
  Trash2Icon,
  UserIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useState } from "react"
import { callBackground } from "@/background/api"
import { announce } from "@/components/keyward/announcer"
import { BusyButton } from "@/components/keyward/busy-button"
import { errorCodeOf } from "@/components/keyward/errors"
import { formatDay } from "@/components/keyward/format"
import { LoginLabel } from "@/components/keyward/login-label"
import { NoteIcon } from "@/components/keyward/note-icon"
import { notify, notifyError } from "@/components/keyward/notify"
import { SiteIcon } from "@/components/keyward/site-icon"
import { confirmsWithSystem } from "@/components/keyward/vault-traits"
import { useAction } from "@/hooks/use-action"
import { useArmedConfirm } from "@/hooks/use-armed-confirm"
import { useCopiedFeedback } from "@/hooks/use-copied-feedback"
import { t } from "@/lib/i18n"
import type {
  ArchivedItem,
  LoginSummary,
  NoteSummary,
  TrashedItem,
  VaultInfo,
} from "@/lib/providers/types"
import type { Settings } from "@/lib/settings"
import { cn } from "@/lib/utils"
import { useTrashActions } from "../detail/trash-actions"
import { listedItemKey } from "./list-place"

/** A row of the list, highlighted while the pointer or the focus is on it. */
function RowShell({
  compact,
  children,
}: {
  compact: boolean
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        "group/row relative flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-muted/80 focus-within:bg-muted/80",
        compact ? "min-h-9" : "min-h-12",
      )}
    >
      {children}
    </div>
  )
}

/** A row's icon tile, which stands apart from the row's highlight. */
function rowIconClass(compact: boolean): string {
  return cn(
    "group-hover/row:bg-background group-focus-within/row:bg-background",
    compact && "size-6",
  )
}

/** The part of a row that opens its item; the arrow keys move between these. */
function OpenItemButton({
  itemKey,
  onOpen,
  children,
}: {
  /** The item's `listedItemKey`, by which the list finds the row again. */
  itemKey: string
  onOpen: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={t("popup.main.viewDetails")}
      data-row={itemKey}
      onClick={onOpen}
      className="flex min-w-0 flex-1 items-center gap-2.5 self-stretch text-left outline-none"
    >
      {children}
    </button>
  )
}

/**
 * A row's buttons, shown while the row is hovered or focused, or while `shown` holds them. They lie
 * over the end of the row's text rather than beside it, so the text takes the row's whole width
 * while they are hidden. Their background is the row's highlight made opaque: the highlight is
 * translucent over the page, and mixing in sRGB gives the colour that shows.
 */
function RowActions({
  shown = false,
  children,
}: {
  shown?: boolean
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        "absolute inset-y-0 right-1.5 flex items-center gap-0.5 opacity-0 transition-opacity duration-100 group-hover/row:opacity-100 group-focus-within/row:opacity-100",
        "bg-(--row-highlight) [--row-highlight:color-mix(in_srgb,var(--muted)_80%,var(--background))]",
        "before:pointer-events-none before:absolute before:inset-y-0 before:right-full before:w-6 before:bg-linear-to-l before:from-(--row-highlight) before:to-transparent",
        shown && "opacity-100",
      )}
    >
      {children}
    </div>
  )
}

function RowActionButton({
  label,
  accessibleLabel = label,
  disabled,
  busy = false,
  onClick,
  children,
}: {
  /** The tooltip, and the name read out unless `accessibleLabel` gives one. */
  label: string
  /** A name that says which item the button acts on, for a list of buttons out of their rows. */
  accessibleLabel?: string
  disabled?: boolean
  /** Shows a spinner in place of the icon and keeps the focus, and with it the row's buttons. */
  busy?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <BusyButton
      variant="ghost"
      size="icon-sm"
      className="hover:bg-background"
      aria-label={accessibleLabel}
      title={label}
      busy={busy}
      disabled={disabled}
      icon={children}
      onClick={onClick}
    />
  )
}

/**
 * Moves the focus off the row of an item that is leaving the list, when the focus is in that row:
 * to the next row, else the previous one, else the search box.
 */
function moveFocusOffRow(itemKey: string): void {
  const rows = [...document.querySelectorAll<HTMLElement>("[data-row]")]
  const index = rows.findIndex((row) => row.dataset.row === itemKey)
  const shell = rows[index]?.parentElement
  if (!shell?.contains(document.activeElement)) return
  const neighbor = rows[index + 1] ?? rows[index - 1]
  if (neighbor) {
    neighbor.focus()
    return
  }
  document.querySelector<HTMLElement>('input[type="search"]')?.focus()
}

/** The part of a trashed or archived item's row that opens it: its icon, name and detail line. */
function ItemRowLink({
  vaultId,
  item,
  detail,
  compact,
  onOpen,
}: {
  vaultId: string
  item: TrashedItem | ArchivedItem
  detail: string
  compact: boolean
  onOpen: () => void
}) {
  return (
    <OpenItemButton itemKey={listedItemKey(vaultId, item.id)} onOpen={onOpen}>
      {item.kind === "login" ? (
        <SiteIcon
          host={item.host}
          text={item.name}
          className={rowIconClass(compact)}
        />
      ) : (
        <NoteIcon className={rowIconClass(compact)} />
      )}
      <LoginLabel primary={item.name} detail={detail} compact={compact} />
    </OpenItemButton>
  )
}

/**
 * A login or note in the trash: restored from one button, deleted for good from another that asks
 * for a second click. Read-only items of an organization only say why they stay.
 */
export function TrashedRow({
  vault,
  item,
  density,
  onOpen,
  onChanged,
}: {
  vault: VaultInfo
  item: TrashedItem
  density: Settings["density"]
  onOpen: () => void
  /** The item left the trash; the list loads again. */
  onChanged: () => void
}) {
  const { running, restore, purge } = useTrashActions({
    vaultId: vault.id,
    itemId: item.id,
    name: item.name,
    onDone: () => {
      moveFocusOffRow(listedItemKey(vault.id, item.id))
      onChanged()
    },
  })
  const { armed, buttonProps } = useArmedConfirm(purge)
  const compact = density === "compact"
  const detail = trashDetail(item)
  // Armed, the button shows its text, which has to be its name for speech input to reach it.
  const purgeLabel = armed
    ? undefined
    : t("popup.trash.purgeFor", { name: item.name })

  useEffect(() => {
    if (armed) announce(t("popup.trash.confirmPurge"))
  }, [armed])

  return (
    <RowShell compact={compact}>
      <ItemRowLink
        vaultId={vault.id}
        item={item}
        detail={detail}
        compact={compact}
        onOpen={onOpen}
      />
      {item.editable && (
        <RowActions shown={armed}>
          {!armed && (
            <RowActionButton
              label={t("popup.trash.restore")}
              accessibleLabel={t("popup.trash.restoreFor", { name: item.name })}
              busy={running === "restore"}
              disabled={running !== null}
              onClick={() => void restore()}
            >
              <ArchiveRestoreIcon />
            </RowActionButton>
          )}
          <BusyButton
            variant={armed ? "destructive" : "ghost"}
            size={armed ? "sm" : "icon-sm"}
            className={cn(!armed && "hover:bg-background")}
            aria-label={purgeLabel}
            title={t("popup.trash.purge")}
            busy={running === "purge"}
            disabled={running !== null}
            icon={<Trash2Icon />}
            {...buttonProps}
          >
            {armed && t("popup.trash.confirmPurge")}
          </BusyButton>
        </RowActions>
      )}
    </RowShell>
  )
}

/** A login or note in the archive: opens on click and can be restored to the active vault. */
export function ArchivedRow({
  vault,
  item,
  density,
  onOpen,
  onChanged,
}: {
  vault: VaultInfo
  item: ArchivedItem
  density: Settings["density"]
  onOpen: () => void
  onChanged: () => void
}) {
  const { busy, run } = useAction()
  const compact = density === "compact"
  const detail = item.username || item.host || ""

  const unarchive = () =>
    run(async () => {
      await callBackground("popup.unarchiveItem", {
        vaultId: vault.id,
        itemId: item.id,
      })
      notify(t("popup.archive.unarchived", { name: item.name }), "success")
      moveFocusOffRow(listedItemKey(vault.id, item.id))
      onChanged()
    })

  return (
    <RowShell compact={compact}>
      <ItemRowLink
        vaultId={vault.id}
        item={item}
        detail={detail}
        compact={compact}
        onOpen={onOpen}
      />
      {item.editable && (
        <RowActions>
          <RowActionButton
            label={t("popup.archive.unarchive")}
            accessibleLabel={t("popup.archive.unarchiveFor", {
              name: item.name,
            })}
            busy={busy}
            onClick={() => void unarchive()}
          >
            <ArchiveRestoreIcon />
          </RowActionButton>
        </RowActions>
      )}
    </RowShell>
  )
}

/** A secure note in a list: opens on click, and copies its text from a button. */
export function NoteRow({
  vault,
  note,
  density,
  onOpen,
}: {
  vault: VaultInfo
  note: NoteSummary
  density: Settings["density"]
  onOpen: () => void
}) {
  const [copied, showCopied] = useCopiedFeedback<true>()
  const { run } = useAction()
  const compact = density === "compact"

  const copy = () =>
    run(async () => {
      const details = await callBackground("popup.note", {
        vaultId: vault.id,
        noteId: note.id,
      })
      if (details.withheld) {
        notify(t("popup.note.withheld"))
        return
      }
      if (!details.text) return
      await callBackground("popup.copyText", {
        text: details.text,
        secret: true,
      })
      showCopied(true)
    })

  return (
    <RowShell compact={compact}>
      <OpenItemButton
        itemKey={listedItemKey(vault.id, note.id)}
        onOpen={onOpen}
      >
        <NoteIcon className={rowIconClass(compact)} />
        <LoginLabel
          primary={note.name}
          detail={t("popup.note.title")}
          compact={compact}
        />
      </OpenItemButton>
      <RowActions>
        <RowActionButton
          label={t("popup.note.copy")}
          onClick={() => void copy()}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
        </RowActionButton>
      </RowActions>
    </RowShell>
  )
}

type Copyable = "username" | "password" | "code"

export function LoginRow({
  vault,
  login,
  density,
  nameFirst = false,
  onOpen,
}: {
  vault: VaultInfo
  login: LoginSummary
  density: Settings["density"]
  /**
   * Shows the login's name above its username, as in a list sorted by name. A site's own list
   * shows the username first, since every login there is for the same site.
   */
  nameFirst?: boolean
  onOpen: () => void
}) {
  const [copied, showCopied] = useCopiedFeedback<Copyable>()
  // The system asks for Touch ID before some vaults hand out a password; the row says so meanwhile.
  const [confirming, setConfirming] = useState(false)
  const compact = density === "compact"
  const ids = { vaultId: vault.id, loginId: login.id }
  const secondLine = nameFirst
    ? login.username || t("common.noUsername")
    : login.title

  const copy = async (what: Copyable) => {
    if (what === "password" && confirmsWithSystem(vault)) setConfirming(true)
    try {
      if (what === "username")
        await callBackground("popup.copyText", { text: login.username })
      else if (what === "password")
        await callBackground("popup.copyPassword", ids)
      else {
        const { code } = await callBackground("popup.oneTimeCode", ids)
        await callBackground("popup.copyText", { text: code, secret: true })
      }
      showCopied(what)
    } catch (error) {
      // The login's details ask for the master password, after which it can be copied.
      if (errorCodeOf(error) === "bitwarden.reprompt") onOpen()
      else notifyError(error)
    } finally {
      setConfirming(false)
    }
  }

  return (
    <RowShell compact={compact}>
      <OpenItemButton
        itemKey={listedItemKey(vault.id, login.id)}
        onOpen={onOpen}
      >
        <SiteIcon
          host={login.host}
          text={login.title}
          className={rowIconClass(compact)}
        />
        <LoginLabel
          primary={nameFirst ? login.title : login.username}
          detail={confirming ? t("popup.main.confirmTouchId") : secondLine}
          compact={compact}
        />
      </OpenItemButton>
      <RowActions shown={confirming}>
        {login.username && (
          <RowActionButton
            label={t("popup.copyUsername")}
            accessibleLabel={t("popup.copyUsernameFor", { name: login.title })}
            onClick={() => void copy("username")}
          >
            {copied === "username" ? <CheckIcon /> : <UserIcon />}
          </RowActionButton>
        )}
        <RowActionButton
          label={t("popup.copyPassword")}
          accessibleLabel={t("popup.copyPasswordFor", { name: login.title })}
          onClick={() => void copy("password")}
        >
          {copied === "password" ? <CheckIcon /> : <KeyRoundIcon />}
        </RowActionButton>
        {login.hasCode && (
          <RowActionButton
            label={t("popup.copyCode")}
            onClick={() => void copy("code")}
          >
            {copied === "code" ? <CheckIcon /> : <TimerIcon />}
          </RowActionButton>
        )}
      </RowActions>
    </RowShell>
  )
}

/**
 * The line under a trashed item's name: when it was deleted or that it is read-only, then its
 * username or kind, which truncation and the row's actions cut first.
 */
function trashDetail(item: TrashedItem): string {
  const lead =
    item.kind === "note"
      ? t("popup.note.title")
      : item.username || (item.host !== item.name ? item.host : "") || ""
  let status = ""
  if (!item.editable) status = t("popup.trash.readOnlyStatus")
  else if (item.deletedAt !== undefined)
    status = t("popup.trash.deletedOn", { date: formatDay(item.deletedAt) })
  return [status, lead].filter(Boolean).join(" · ")
}
