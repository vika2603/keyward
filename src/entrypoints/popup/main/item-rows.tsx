import {
  ArchiveRestoreIcon,
  CheckIcon,
  CopyIcon,
  KeyRoundIcon,
  PinIcon,
  TimerIcon,
  Trash2Icon,
  UserIcon,
} from "lucide-react"
import { type ReactNode, useState } from "react"
import { callBackground } from "@/background/api"
import { BusyButton } from "@/components/keyward/busy-button"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { errorCodeOf } from "@/components/keyward/errors"
import { formatDay } from "@/components/keyward/format"
import { LoginLabel } from "@/components/keyward/login-label"
import { NoteIcon } from "@/components/keyward/note-icon"
import { notify, notifyError } from "@/components/keyward/notify"
import { SiteIcon } from "@/components/keyward/site-icon"
import { confirmsWithSystem } from "@/components/keyward/vault-traits"
import { useAction } from "@/hooks/use-action"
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
import type { ItemDrag } from "./use-folder-drag"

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
        "group/row relative flex items-center gap-1.5 rounded-lg pr-1 pl-2 transition-colors hover:bg-accent has-[:focus-visible]:bg-accent has-[[data-row]:focus-visible]:bg-accent-pressed has-[[data-row]:focus-visible]:ring-1 has-[[data-row]:focus-visible]:ring-inset has-[[data-row]:focus-visible]:ring-brand-ink/25",
        compact ? "min-h-9 py-1" : "min-h-13 py-2",
      )}
    >
      {children}
    </div>
  )
}

/** A smaller icon keeps the center and the name's place of a larger one. */
function rowIconClass(compact: boolean): string {
  return compact ? "mx-0.5 size-6 text-xs" : "size-7"
}

/** The part of a row that opens its item; the arrow keys move between these. */
function OpenItemButton({
  itemKey,
  drag,
  onOpen,
  children,
}: {
  /** The item's `listedItemKey`, by which the list finds the row again. */
  itemKey: string
  drag?: ItemDrag
  onOpen: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={t("popup.main.viewDetails")}
      {...drag}
      data-row={itemKey}
      onClick={onOpen}
      className="flex min-w-0 flex-1 items-center gap-2.5 self-stretch pr-1 text-left outline-none"
    >
      {children}
    </button>
  )
}

/** Let long labels use the full row until its actions appear. Touch users always get direct actions. */
function RowActions({
  children,
  quickCopy = false,
}: {
  children: ReactNode
  quickCopy?: boolean
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-0.5 text-muted-foreground",
        quickCopy &&
          "[@media(hover:hover)]:absolute right-1 group-hover/row:static group-has-[:focus-visible]/row:static [@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-has-[:focus-visible]/row:pointer-events-auto group-has-[:focus-visible]/row:opacity-100 in-[[data-dragging]]:opacity-0!",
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
      className="hover:bg-card hover:text-brand-ink focus-visible:bg-card focus-visible:text-brand-ink dark:hover:bg-card"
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
        <NoteIcon kind={item.recordKind} className={rowIconClass(compact)} />
      )}
      <LoginLabel primary={item.name} detail={detail} compact={compact} />
    </OpenItemButton>
  )
}

/**
 * A login or note in the trash: restored from one button, deleted for good from another that asks
 * first in a dialog. Read-only items of an organization only say why they stay.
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
  const [askingToPurge, setAskingToPurge] = useState(false)
  const compact = density === "compact"
  const detail = trashDetail(item)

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
            label={t("popup.trash.restore")}
            accessibleLabel={t("popup.trash.restoreFor", { name: item.name })}
            busy={running === "restore"}
            disabled={running !== null}
            onClick={() => void restore()}
          >
            <ArchiveRestoreIcon />
          </RowActionButton>
          <RowActionButton
            label={t("popup.trash.purge")}
            accessibleLabel={t("popup.trash.purgeFor", { name: item.name })}
            busy={running === "purge"}
            disabled={running !== null}
            onClick={() => setAskingToPurge(true)}
          >
            <Trash2Icon />
          </RowActionButton>
        </RowActions>
      )}
      <ConfirmDialog
        open={askingToPurge}
        title={t("popup.trash.purgeTitle", { name: item.name })}
        description={t("popup.cannotUndo")}
        confirmLabel={t("popup.trash.purge")}
        onClose={() => setAskingToPurge(false)}
        onConfirm={() => void purge()}
      />
    </RowShell>
  )
}

export function useUnarchive(
  vaultId: string,
  item: ArchivedItem,
  onChanged: () => void,
) {
  const { busy, run } = useAction()
  const unarchive = () =>
    run(async () => {
      await callBackground("popup.unarchiveItem", {
        vaultId,
        itemId: item.id,
      })
      notify(t("popup.archive.unarchived", { name: item.name }), "success")
      moveFocusOffRow(listedItemKey(vaultId, item.id))
      onChanged()
    })

  return { busy, unarchive }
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
  const { busy, unarchive } = useUnarchive(vault.id, item, onChanged)
  const compact = density === "compact"
  const detail = item.username || item.host || ""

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

export async function copyNoteText(vaultId: string, noteId: string) {
  const details = await callBackground("popup.note", {
    vaultId,
    noteId,
  })
  if (details.withheld) {
    notify(t("popup.detail.withheld"))
    return false
  }
  if (!details.text) return false
  await callBackground("popup.copyText", {
    text: details.text,
    secret: true,
  })
  return true
}

/** A secure note in a list: opens on click, and copies its text from a button. */
export function NoteRow({
  vault,
  note,
  density,
  drag,
  onOpen,
}: {
  vault: VaultInfo
  note: NoteSummary
  density: Settings["density"]
  drag?: ItemDrag
  onOpen: () => void
}) {
  const [copied, showCopied] = useCopiedFeedback<true>()
  const { run } = useAction()
  const compact = density === "compact"

  const copy = () =>
    run(async () => {
      if (await copyNoteText(vault.id, note.id)) showCopied(true)
    })

  return (
    <RowShell compact={compact}>
      <OpenItemButton
        drag={drag}
        itemKey={listedItemKey(vault.id, note.id)}
        onOpen={onOpen}
      >
        <NoteIcon kind={note.recordKind} className={rowIconClass(compact)} />
        <span className="truncate text-sm font-medium" title={note.name}>
          {note.name}
        </span>
        <span className="sr-only">
          {note.recordKind
            ? t(`popup.record.${note.recordKind}`)
            : t("popup.note.title")}
        </span>
      </OpenItemButton>
      {!note.recordKind && (
        <RowActions quickCopy>
          <RowActionButton
            label={t("popup.note.copy")}
            onClick={() => void copy()}
          >
            {copied ? <CheckIcon className="text-success" /> : <CopyIcon />}
          </RowActionButton>
        </RowActions>
      )}
    </RowShell>
  )
}

type Copyable = "username" | "password" | "code"

export async function copyLoginField(
  vaultId: string,
  login: LoginSummary,
  what: Copyable,
) {
  const ids = { vaultId, loginId: login.id }
  if (what === "username")
    await callBackground("popup.copyText", { text: login.username })
  else if (what === "password") await callBackground("popup.copyPassword", ids)
  else {
    const { code } = await callBackground("popup.oneTimeCode", ids)
    await callBackground("popup.copyText", { text: code, secret: true })
  }
}

export function LoginRow({
  vault,
  login,
  density,
  nameFirst = false,
  drag,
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
  drag?: ItemDrag
  onOpen: () => void
}) {
  const [copied, showCopied] = useCopiedFeedback<Copyable>()
  // The system asks for Touch ID before some vaults hand out a password; the row says so meanwhile.
  const [confirming, setConfirming] = useState(false)
  const compact = density === "compact"
  const site =
    login.host &&
    login.title &&
    login.title.toLowerCase() !== login.host.toLowerCase()
      ? `${login.host} · ${login.title}`
      : login.host || login.title
  const secondLine = nameFirst
    ? login.username || login.host || t("common.noUsername")
    : site

  const copy = async (what: Copyable) => {
    if (what === "password" && confirmsWithSystem(vault)) setConfirming(true)
    try {
      await copyLoginField(vault.id, login, what)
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
        drag={drag}
        itemKey={listedItemKey(vault.id, login.id)}
        onOpen={onOpen}
      >
        <SiteIcon
          host={login.host}
          text={login.title || login.host || login.username}
          className={rowIconClass(compact)}
        />
        {login.color && (
          <span
            className="size-2 shrink-0 rounded-full"
            style={{ backgroundColor: login.color }}
          />
        )}
        <LoginLabel
          lastUsed={!nameFirst && !confirming && login.lastUsed}
          primary={login.nickname || (nameFirst ? login.title : login.username)}
          detail={
            confirming
              ? t("popup.main.confirmTouchId")
              : (login.nickname && login.username) || secondLine
          }
          compact={compact}
        />
        {login.pinned && (
          <PinIcon
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-label={t("popup.main.pinned")}
          />
        )}
      </OpenItemButton>
      <RowActions quickCopy>
        {login.hasCode && (
          <RowActionButton
            label={t("popup.copyCode")}
            accessibleLabel={t("popup.copyCodeFor", { name: login.title })}
            onClick={() => void copy("code")}
          >
            {copied === "code" ? (
              <CheckIcon className="text-success" />
            ) : (
              <TimerIcon />
            )}
          </RowActionButton>
        )}
        {login.username && (
          <RowActionButton
            label={t("popup.copyUsername")}
            accessibleLabel={t("popup.copyUsernameFor", { name: login.title })}
            onClick={() => void copy("username")}
          >
            {copied === "username" ? (
              <CheckIcon className="text-success" />
            ) : (
              <UserIcon />
            )}
          </RowActionButton>
        )}
        <RowActionButton
          label={t("popup.copyPassword")}
          accessibleLabel={t("popup.copyPasswordFor", { name: login.title })}
          onClick={() => void copy("password")}
        >
          {copied === "password" ? (
            <CheckIcon className="text-success" />
          ) : (
            <KeyRoundIcon />
          )}
        </RowActionButton>
      </RowActions>
    </RowShell>
  )
}

/**
 * The line under a trashed item's name: when it was deleted or that it is read-only, then its
 * username or kind, which truncation and the row's actions cut first.
 */
function trashDetail(item: TrashedItem): string {
  const noteLabel = item.recordKind
    ? t(`popup.record.${item.recordKind}`)
    : t("popup.note.title")
  const lead =
    item.kind === "note"
      ? noteLabel
      : item.username || (item.host !== item.name ? item.host : "") || ""
  let status = ""
  if (!item.editable) status = t("popup.trash.readOnlyStatus")
  else if (item.deletedAt !== undefined)
    status = t("popup.trash.deletedOn", { date: formatDay(item.deletedAt) })
  return [status, lead].filter(Boolean).join(" · ")
}
