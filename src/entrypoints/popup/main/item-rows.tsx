import * as Icons from "lucide-react"
import { type ReactNode, useContext, useState } from "react"
import { callBackground } from "@/background/api"
import { errorCodeOf } from "@/components/keyward/errors"
import { formatDay } from "@/components/keyward/format"
import { LoginLabel } from "@/components/keyward/login-label"
import { NoteIcon } from "@/components/keyward/note-icon"
import { notify, notifyError } from "@/components/keyward/notify"
import { SiteIcon } from "@/components/keyward/site-icon"
import { confirmsWithSystem } from "@/components/keyward/vault-traits"
import { BusyButton } from "@/components/ui/button"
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
import { PanelSelection, SiteHeadingHost } from "../navigation-context"
import {
  ArchiveActions,
  rowButtonClass,
  TrashActions,
} from "../recovery-actions"
import { listedItemKey } from "./list-place"
import type { ItemDrag } from "./use-folder-drag"

/** A row of the list, highlighted while the pointer or the focus is on it. */
function RowShell(props: { compact: boolean; children: ReactNode }) {
  return (
    <div
      className={cn(
        "group/row relative isolate flex items-center gap-1.5 rounded-lg pr-1 pl-2 transition-colors hover:bg-accent has-[:focus-visible]:bg-accent has-[[data-row]:focus-visible]:bg-accent-pressed has-[[data-row]:focus-visible]:ring-1 has-[[data-row]:focus-visible]:ring-inset has-[[data-row]:focus-visible]:ring-brand-ink/25",
        "has-[[aria-current=true]]:bg-accent has-[[aria-current=true]]:ring-1 has-[[aria-current=true]]:ring-inset has-[[aria-current=true]]:ring-accent-border",
        props.compact ? "min-h-9 py-1" : "min-h-13 py-2",
      )}
    >
      {props.children}
    </div>
  )
}

/** A smaller icon keeps the center and the name's place of a larger one. */
function rowIconClass(compact: boolean): string {
  return compact ? "mx-0.5 size-6 text-xs" : "size-7"
}

/** The part of a row that opens its item; the arrow keys move between these. */
function OpenItemButton(props: {
  /** The item's `listedItemKey`, by which the list finds the row again. */
  itemKey: string
  drag?: ItemDrag
  onOpen: () => void
  children: ReactNode
}) {
  const selected = useContext(PanelSelection)
  return (
    <button
      type="button"
      aria-current={selected === props.itemKey || undefined}
      title={t("popup.main.viewDetails")}
      {...props.drag}
      data-row={props.itemKey}
      onClick={props.onOpen}
      // Extend the native button into the row padding without covering labels or actions.
      className="flex min-w-0 flex-1 items-center gap-2.5 self-stretch pr-1 text-left outline-none before:absolute before:inset-0 before:-z-1 before:rounded-lg"
    >
      {props.children}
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
        "pointer-events-none flex shrink-0 items-center gap-0.5 text-muted-foreground [&>button]:pointer-events-auto",
        quickCopy &&
          "[@media(hover:hover)]:absolute right-1 group-hover/row:static group-has-[:focus-visible]/row:static [@media(hover:hover)]:[&>button]:pointer-events-none [@media(hover:hover)]:opacity-0 group-hover/row:[&>button]:pointer-events-auto group-hover/row:opacity-100 group-has-[:focus-visible]/row:[&>button]:pointer-events-auto group-has-[:focus-visible]/row:opacity-100 in-[[data-dragging]]:opacity-0!",
      )}
    >
      {children}
    </div>
  )
}

function RowActionButton(props: {
  label: string
  accessibleLabel?: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <BusyButton
      variant="ghost"
      size="icon-sm"
      className={rowButtonClass}
      aria-label={props.accessibleLabel ?? props.label}
      title={props.label}
      busy={false}
      icon={props.children}
      onClick={props.onClick}
    />
  )
}

/**
 * Moves the focus off the row of an item that is leaving the list, when the focus is in that row:
 * to the next row, else the previous one, else the search box.
 */
export function moveFocusOffRow(itemKey: string): void {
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
function ItemRowLink(props: {
  vaultId: string
  item: TrashedItem | ArchivedItem
  detail: string
  compact: boolean
  onOpen: () => void
}) {
  const { item } = props
  return (
    <OpenItemButton
      itemKey={listedItemKey(props.vaultId, item.id)}
      onOpen={props.onOpen}
    >
      {item.kind === "login" ? (
        <SiteIcon
          host={item.host}
          text={item.name}
          className={rowIconClass(props.compact)}
        />
      ) : (
        <NoteIcon
          kind={item.recordKind}
          className={rowIconClass(props.compact)}
        />
      )}
      <LoginLabel
        primary={item.name}
        detail={props.detail}
        compact={props.compact}
      />
    </OpenItemButton>
  )
}

interface StoredRowProps<Item> {
  vault: VaultInfo
  item: Item
  density: Settings["density"]
  onOpen: () => void
  onChanged: () => void
}

function StoredRow(
  props: StoredRowProps<TrashedItem | ArchivedItem> & {
    detail: string
    Actions: typeof TrashActions
  },
) {
  const { item } = props
  const compact = props.density === "compact"
  return (
    <RowShell compact={compact}>
      <ItemRowLink
        vaultId={props.vault.id}
        item={item}
        detail={props.detail}
        compact={compact}
        onOpen={props.onOpen}
      />
      {item.editable && (
        <RowActions>
          <props.Actions
            row
            vaultId={props.vault.id}
            itemId={item.id}
            name={item.name}
            editable={item.editable}
            onDone={() => {
              moveFocusOffRow(listedItemKey(props.vault.id, item.id))
              props.onChanged()
            }}
          />
        </RowActions>
      )}
    </RowShell>
  )
}

export function TrashedRow(props: StoredRowProps<TrashedItem>) {
  return (
    <StoredRow
      {...props}
      detail={trashDetail(props.item)}
      Actions={TrashActions}
    />
  )
}

export function ArchivedRow(props: StoredRowProps<ArchivedItem>) {
  return (
    <StoredRow
      {...props}
      detail={props.item.username || props.item.host || ""}
      Actions={ArchiveActions}
    />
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
export function NoteRow(props: {
  vault: VaultInfo
  note: NoteSummary
  density: Settings["density"]
  drag?: ItemDrag
  onOpen: () => void
}) {
  const { note } = props
  const [copied, showCopied] = useCopiedFeedback<true>()
  const { run } = useAction()
  const compact = props.density === "compact"

  const copy = () =>
    run(async () => {
      if (await copyNoteText(props.vault.id, note.id)) showCopied(true)
    })

  return (
    <RowShell compact={compact}>
      <OpenItemButton
        drag={props.drag}
        itemKey={listedItemKey(props.vault.id, note.id)}
        onOpen={props.onOpen}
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
            {copied ? <Icons.Check className="text-success" /> : <Icons.Copy />}
          </RowActionButton>
        </RowActions>
      )}
    </RowShell>
  )
}

const copyFields = {
  username: ["popup.copyUsername", Icons.User],
  password: ["popup.copyPassword", Icons.KeyRound],
  code: ["popup.copyCode", Icons.Timer],
} as const
type Copyable = keyof typeof copyFields

/** Both menus expose the same fields. The primary password action stays at the end of a row. */
export function copyActions(login: LoginSummary, order: readonly Copyable[]) {
  return order.flatMap((field) => {
    if (
      (field === "username" && !login.username) ||
      (field === "code" && !login.hasCode)
    )
      return []
    const [label, Icon] = copyFields[field]
    return [{ field, label, Icon }]
  })
}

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

export function LoginRow(props: {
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
  const { login, nameFirst = false, onOpen } = props
  const [copied, showCopied] = useCopiedFeedback<Copyable>()
  // The system asks for Touch ID before some vaults hand out a password; the row says so meanwhile.
  const [confirming, setConfirming] = useState(false)
  const compact = props.density === "compact"
  const currentSite = useContext(SiteHeadingHost)
  const host = login.host?.toLowerCase()
  const sameTitle = host && host === login.title.toLowerCase()
  const showHost = host && host !== currentSite?.toLowerCase()
  const site = [showHost && login.host, !sameTitle && login.title]
    .filter(Boolean)
    .join(" · ")
  const secondLine = nameFirst
    ? login.username || (!sameTitle && login.host) || t("common.noUsername")
    : site

  const copy = async (what: Copyable) => {
    if (what === "password" && confirmsWithSystem(props.vault))
      setConfirming(true)
    try {
      await copyLoginField(props.vault.id, login, what)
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
        drag={props.drag}
        itemKey={listedItemKey(props.vault.id, login.id)}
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
          <Icons.Pin
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-label={t("popup.main.pinned")}
          />
        )}
      </OpenItemButton>
      <RowActions quickCopy>
        {copyActions(login, ["code", "username", "password"]).map(
          ({ field, label, Icon }) => (
            <RowActionButton
              key={field}
              label={t(label)}
              accessibleLabel={t(`${label}For`, { name: login.title })}
              onClick={() => void copy(field)}
            >
              {copied === field ? (
                <Icons.Check className="text-success" />
              ) : (
                <Icon />
              )}
            </RowActionButton>
          ),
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
