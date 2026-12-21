import { ContextMenu } from "@base-ui/react/context-menu"
import {
  ArchiveRestoreIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  ExternalLinkIcon,
  FolderIcon,
  FolderInputIcon,
  FolderPlusIcon,
  InfoIcon,
  KeyRoundIcon,
  LayersIcon,
  ListFilterIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  StarIcon,
  StarOffIcon,
  TimerIcon,
  Trash2Icon,
  UserIcon,
  UsersIcon,
} from "lucide-react"
import {
  createContext,
  type ReactElement,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { callBackground } from "@/background/api"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { errorCodeOf, isUnsupportedRequest } from "@/components/keyward/errors"
import { nestedFolderChoices } from "@/components/keyward/folder-tree"
import { notify, notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { useAction } from "@/hooks/use-action"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { t } from "@/lib/i18n"
import type { VaultGroups } from "@/lib/providers/types"
import { useTrashActions } from "../detail/trash-actions"
import type { View } from "../views"
import type { ListRow } from "./all-items"
import type { FolderRow } from "./folder-view"
import { GroupFilterContext, MY_VAULT, scopedFilters } from "./group-filter"
import { copyLoginField, copyNoteText, useUnarchive } from "./item-rows"
import type { useFolderDrag } from "./use-folder-drag"
import { type EntryRow, entryOf } from "./use-row-selection"

export const OpenPasswordsContext = createContext<
  (site?: string) => Promise<void>
>(async (site) => {
  await callBackground("apple.openPasswordsApp", { site })
})

type Target = EntryRow | (FolderRow & { folderId: string })
type Choice = { id: string | null; name: string }
type Picker = {
  title: string
  kind: "folder" | "collection"
  choices: Choice[]
  choose: (choice: Choice) => void
}
type Actions = Pick<ReturnType<typeof useFolderDrag>, "move" | "askCollection">

function destinations(
  row: EntryRow,
  folders: Actions,
  groups: VaultGroups | null,
): Picker[] {
  if (!groups) return []
  const entry = entryOf(row)
  const { grouping } = entry
  const result: Picker[] = []
  const choices: Choice[] = nestedFolderChoices(groups.folders).filter(
    (folder) => folder.id !== grouping?.folderId,
  )
  if (grouping?.folderId)
    choices.unshift({ id: null, name: t("popup.main.filter.noFolder") })
  if (choices.length)
    result.push({
      title: t("popup.folders.move"),
      kind: "folder",
      choices,
      choose: ({ id, name }) => void folders.move([entry], id, name),
    })
  if (!grouping?.organizationId || grouping.collectionReadOnly) return result
  const org = groups.organizations.find(
    (candidate) => candidate.id === grouping.organizationId,
  )
  if (!org) return result
  const collections = groups.collections.filter(
    (c) => c.organizationId === org.id,
  )
  const assigned = collections.filter((c) =>
    grouping.collectionIds.includes(c.id),
  )
  for (const remove of [false, true]) {
    if (remove && assigned.length < 2) continue
    const options = collections.filter(
      (c) => !c.readOnly && grouping.collectionIds.includes(c.id) === remove,
    )
    if (!options.length) continue
    result.push({
      title: t(remove ? "popup.collections.remove" : "popup.collections.add"),
      kind: "collection",
      choices: nestedFolderChoices(options),
      choose: ({ id, name }) => {
        if (id)
          folders.askCollection([entry], id, `${org.name}/${name}`, remove)
      },
    })
  }
  return result
}

/** Keep long paths inside the popup, even when the menu opened against its right edge. */
function DestinationPicker({
  picker,
  close,
}: {
  picker: Picker
  close: () => void
}) {
  const [search, setSearch] = useState("")
  const Icon = picker.kind === "folder" ? FolderIcon : LayersIcon
  const options = picker.choices.filter((c) =>
    c.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  )
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent className="max-w-[330px] gap-3">
        <DialogHeader>
          <DialogTitle className="pr-6 text-sm">{picker.title}</DialogTitle>
        </DialogHeader>
        {picker.choices.length > 8 && (
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("popup.main.search")}
            aria-label={t("popup.main.search")}
          />
        )}
        <div className="-mx-2 max-h-[52vh] overflow-y-auto">
          {options.map((choice) => (
            <button
              type="button"
              key={choice.id ?? ""}
              className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left [overflow-wrap:anywhere] outline-none hover:bg-accent focus-visible:bg-accent-pressed"
              onClick={() => {
                close()
                picker.choose(choice)
              }}
            >
              <Icon className="size-4 shrink-0 text-muted-foreground" />
              {choice.name}
            </button>
          ))}
          {!options.length && (
            <p className="px-2 text-muted-foreground [overflow-wrap:anywhere]">
              {t("popup.main.noMatches")}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function FolderForm({
  row,
  create,
  close,
  onChanged,
}: {
  row: FolderRow & { folderId: string }
  create: boolean
  close: () => void
  onChanged?: () => void
}) {
  const [name, setName] = useState(create ? "" : row.path)
  const { busy, run } = useAction()
  const title = t(create ? "popup.folders.sub" : "popup.folders.rename")
  const folders = useContext(GroupFilterContext)?.vaults.find(
    (vault) => vault.id === row.vaultId,
  )?.groups?.folders
  const path = create ? `${row.path}/${name.trim()}` : name.trim()
  const duplicate = folders?.some(
    (folder) => folder.name === path && (create || folder.id !== row.folderId),
  )
  const valid =
    !duplicate &&
    path !== row.path &&
    path.split("/").every((part) => part.trim())
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogContent className="max-w-[330px] gap-3">
        <DialogHeader>
          <DialogTitle className="pr-6 text-sm [overflow-wrap:anywhere]">
            {title}
          </DialogTitle>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (!valid) return
            void run(async () => {
              const { vaultId, folderId } = row
              if (create)
                await callBackground("popup.createFolder", {
                  vaultId,
                  name: path,
                })
              else
                await callBackground("popup.renameFolder", {
                  vaultId,
                  folderId,
                  name: path,
                })
              close()
              onChanged?.()
            })
          }}
        >
          {create && (
            <div className="truncate" title={row.path}>
              {row.path}/
            </div>
          )}
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label={title}
            autoComplete="off"
            readOnly={busy}
          />
          {duplicate && (
            <p className="text-destructive">{t("popup.folders.duplicate")}</p>
          )}
          {!create && row.hasSubfolders && (
            <p>{t("popup.folders.parentRename")}</p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={close}
            >
              {t("popup.cancel")}
            </Button>
            <Button type="submit" disabled={!valid || busy}>
              {t(create ? "popup.folders.create" : "popup.folders.save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EntryActions({
  row,
  folders,
  onNavigate,
  onChanged,
  askDelete,
  pick,
}: {
  row: EntryRow
  folders: Actions
  onNavigate?: (view: View) => void
  onChanged?: () => void
  askDelete: () => void
  pick: (picker: Picker) => void
}) {
  const { run } = useAction()
  const { vault } = row
  const { vaultId, itemId, grouping } = entryOf(row)
  const pinHost = row.type === "login" && row.login.pinnedFor
  const { favorite } = row.type === "login" ? row.login : row.note
  const openPasswords = useContext(OpenPasswordsContext)
  const apple = vault.kind === "apple" && row.type === "login"
  const editable = !apple && !grouping?.collectionReadOnly
  // Site matches have no library data. Fetch only this account's destinations on right-click.
  const { data: groups } = useBackgroundQuery(
    "popup.groups",
    { vaultId },
    {
      enabled: !apple && !vault.groups,
      onError: (error) => {
        if (!isUnsupportedRequest(error)) notifyError(error)
      },
    },
  )
  const choices = apple
    ? []
    : destinations(row, folders, vault.groups ?? groups)
  const detail = () =>
    onNavigate?.(
      row.type === "login"
        ? { name: "detail", vault, login: row.login }
        : { name: "note", vault, note: row.note },
    )
  function copy(what: "username" | "password" | "code" | "note") {
    void run(async () => {
      try {
        if (row.type === "login" && what !== "note")
          await copyLoginField(vaultId, row.login, what)
        else if (!(await copyNoteText(vaultId, itemId))) return
        notify(t("popup.copied"), "success")
      } catch (error) {
        if (errorCodeOf(error) !== "bitwarden.reprompt" || !onNavigate)
          throw error
        detail()
      }
    })
  }
  return (
    <>
      {row.type === "login" ? (
        <>
          {row.login.username && (
            <DropdownMenuItem onClick={() => copy("username")}>
              <UserIcon />
              {t("popup.copyUsername")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => copy("password")}>
            <KeyRoundIcon />
            {t("popup.copyPassword")}
          </DropdownMenuItem>
          {row.login.hasCode && (
            <DropdownMenuItem onClick={() => copy("code")}>
              <TimerIcon />
              {t("popup.copyCode")}
            </DropdownMenuItem>
          )}
        </>
      ) : (
        <DropdownMenuItem onClick={() => copy("note")}>
          <CopyIcon />
          {t("popup.note.copy")}
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
      {onNavigate && (
        <DropdownMenuItem onClick={detail}>
          <InfoIcon />
          {t("popup.main.viewDetails")}
        </DropdownMenuItem>
      )}
      {apple && (
        <>
          {onNavigate && row.login.canUpdatePassword && (
            <DropdownMenuItem
              onClick={() =>
                onNavigate({ name: "editCredentials", vault, login: row.login })
              }
            >
              <PencilIcon />
              {t("popup.detail.edit")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => void run(() => openPasswords(row.login.host))}
          >
            <ExternalLinkIcon />
            {t("popup.detail.openInPasswordsApp")}
          </DropdownMenuItem>
        </>
      )}
      {editable && onNavigate && (
        <DropdownMenuItem
          onClick={() =>
            onNavigate(
              row.type === "login"
                ? { name: "edit", vault, login: row.login }
                : { name: "editNote", vault, note: row.note },
            )
          }
        >
          <PencilIcon />
          {t("popup.detail.edit")}
        </DropdownMenuItem>
      )}
      {pinHost && row.type === "login" && (
        <DropdownMenuItem
          onClick={() =>
            void run(() =>
              callBackground("popup.pin", {
                vaultId,
                loginId: itemId,
                host: pinHost,
                pinned: !row.login.pinned,
              }),
            )
          }
        >
          {row.login.pinned ? <PinOffIcon /> : <PinIcon />}
          {t(row.login.pinned ? "popup.main.unpin" : "popup.main.pin")}
        </DropdownMenuItem>
      )}
      {!apple && (
        <DropdownMenuItem
          onClick={() =>
            void run(async () => {
              await callBackground("popup.setFavorite", {
                vaultId,
                itemId,
                favorite: !favorite,
              })
              onChanged?.()
            })
          }
        >
          {favorite ? <StarOffIcon /> : <StarIcon />}
          {t(favorite ? "popup.detail.unfavorite" : "popup.detail.favorite")}
        </DropdownMenuItem>
      )}
      {choices.map((picker) => (
        <DropdownMenuItem key={picker.title} onClick={() => pick(picker)}>
          {picker.kind === "folder" ? <FolderInputIcon /> : <LayersIcon />}
          {picker.title}
        </DropdownMenuItem>
      ))}
      {editable && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={askDelete}>
            <Trash2Icon />
            {t("popup.detail.moveToTrash")}
          </DropdownMenuItem>
        </>
      )}
    </>
  )
}

type StoredRow = Extract<ListRow, { type: "archived" | "trashed" }>

function RestoreAction({
  row,
  onChanged,
}: {
  row: StoredRow
  onChanged: () => void
}) {
  if (row.type === "archived")
    return <UnarchiveAction row={row} onChanged={onChanged} />
  return <RestoreTrashAction row={row} onChanged={onChanged} />
}

function UnarchiveAction({
  row,
  onChanged,
}: {
  row: Extract<StoredRow, { type: "archived" }>
  onChanged: () => void
}) {
  const { unarchive } = useUnarchive(row.vault.id, row.item, onChanged)
  return (
    <DropdownMenuItem onClick={() => void unarchive()}>
      <ArchiveRestoreIcon />
      {t("popup.archive.unarchive")}
    </DropdownMenuItem>
  )
}

function RestoreTrashAction({
  row,
  onChanged,
}: {
  row: Extract<StoredRow, { type: "trashed" }>
  onChanged: () => void
}) {
  const { restore } = useTrashActions({
    vaultId: row.vault.id,
    itemId: row.item.id,
    name: row.name,
    onDone: onChanged,
  })
  return (
    <DropdownMenuItem onClick={() => void restore()}>
      <ArchiveRestoreIcon />
      {t("popup.trash.restore")}
    </DropdownMenuItem>
  )
}

/** Browsing is independent of the right to move items or rename a folder. */
function BranchActions({
  row,
  toggle,
}: {
  row: FolderRow | Extract<ListRow, { type: "vault" }>
  toggle: () => void
}) {
  const context = useContext(GroupFilterContext)
  const { run } = useAction()
  const canToggle = row.type === "vault" || !row.empty
  const choose = () => {
    if (!context) return
    if (row.type === "vault")
      return context.onChange(scopedFilters(row.vault.id))
    if (row.icon === "organization")
      return context.onChange(
        scopedFilters(row.vaultId, { owner: row.organizationId || MY_VAULT }),
      )
    if (row.icon === "collection")
      return context.onChange(
        scopedFilters(row.vaultId, {
          collection: row.filterId,
          owner: row.organizationId,
        }),
      )
    context.onChange(scopedFilters(row.vaultId, { folder: row.filterId }))
  }
  const labels = {
    organization: "popup.main.filter.byOwner",
    collection: "popup.main.filter.byCollection",
    folder: "popup.main.filter.byFolder",
  } as const
  const canFilter =
    row.type === "vault" || row.icon === "organization" || row.filterId
  return (
    <>
      {context && canFilter && (
        <DropdownMenuItem onClick={choose}>
          {row.type === "vault" ? <UsersIcon /> : <ListFilterIcon />}
          {t(
            row.type === "vault" ? "popup.main.filter.only" : labels[row.icon],
          )}
        </DropdownMenuItem>
      )}
      {canToggle && (
        <DropdownMenuItem onClick={toggle}>
          {row.open ? <ChevronDownIcon /> : <ChevronRightIcon />}
          {t(
            row.open
              ? "popup.main.filter.collapse"
              : "popup.main.filter.expand",
          )}
        </DropdownMenuItem>
      )}
      {row.type === "folder" && !canFilter && (
        <DropdownMenuItem
          onClick={() =>
            void run(async () => {
              await callBackground("popup.copyText", { text: row.path })
            })
          }
        >
          <CopyIcon />
          {t("popup.main.filter.copyPath")}
        </DropdownMenuItem>
      )}
    </>
  )
}

/** One menu per virtual list. Resolve the row once, before scrolling can recycle its element. */
export function ListMenu({
  rows,
  folders,
  open,
  onNavigate,
  onChanged,
  onToggleFolder,
  onToggleVault,
  onOpenStored,
  onHighlight,
  children,
}: {
  rows: readonly ListRow[]
  folders: Actions
  open: boolean
  onNavigate?: (view: View) => void
  onChanged?: () => void
  onToggleFolder?: (key: string) => void
  onToggleVault?: (id: string) => void
  onOpenStored: (row: StoredRow) => void
  onHighlight: (row: ListRow | null) => void
  children: ReactElement
}) {
  // A mouse-opened menu must not refocus its row on dismissal, even when dismissed with Escape.
  const keyboardMenu = useRef(false)
  const actions = useRef<ContextMenu.Root.Actions>(null)
  useLayoutEffect(() => {
    if (!open) return
    // Catch Escape even before focus enters the menu. Base UI can still consider
    // composition active for a tick after Chromium has ended it.
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented)
        return
      event.preventDefault()
      event.stopPropagation()
      actions.current?.close()
    }
    window.addEventListener("keydown", dismiss, true)
    return () => window.removeEventListener("keydown", dismiss, true)
  }, [open])
  const [row, setRow] = useState<ListRow | null>(null)
  const [picker, setPicker] = useState<Picker | null>(null)
  const [form, setForm] = useState<"create" | "rename" | null>(null)
  const [deleting, setDeleting] = useState<{
    target: Target
    open: boolean
  } | null>(null)
  const { run } = useAction()
  const remove = (target: Target) =>
    run(async () => {
      if (target.type === "folder") {
        await callBackground("popup.deleteFolder", {
          vaultId: target.vaultId,
          folderId: target.folderId,
        })
      } else {
        const { vaultId, itemId, name } = entryOf(target)
        if (target.type === "note")
          await callBackground("popup.removeNote", { vaultId, noteId: itemId })
        else
          await callBackground("popup.removeLogin", {
            vaultId,
            loginId: itemId,
          })
        notify(t("popup.detail.deletedNotice", { name }), "success")
      }
      onChanged?.()
    })
  const editableFolder =
    row?.type === "folder" && row.folderId
      ? { ...row, folderId: row.folderId }
      : null
  const folder = deleting?.target.type === "folder" ? deleting.target : null
  return (
    <>
      <ContextMenu.Root
        actionsRef={actions}
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen) return onHighlight(null)
          const target = details.event.target
          const index =
            target instanceof Element
              ? target.closest<HTMLElement>("[data-index]")?.dataset.index
              : undefined
          const item = rows[Number(index)]
          if (!item) return details.cancel()
          setRow(item)
          keyboardMenu.current =
            details.event instanceof MouseEvent &&
            details.event.button !== 2 &&
            !details.event.ctrlKey
          // Chromium focuses the button on right mousedown. A quick Escape can
          // close the popup before its focus manager has taken focus from it.
          const focused = document.activeElement
          if (
            !keyboardMenu.current &&
            focused instanceof HTMLElement &&
            focused.closest("[data-index]")
          )
            focused.blur()
          onHighlight(item)
        }}
      >
        <ContextMenu.Trigger render={children} />
        <DropdownMenuContent
          className="w-auto min-w-44"
          finalFocus={() => keyboardMenu.current}
          side="right"
          sideOffset={3}
        >
          {(row?.type === "vault" || row?.type === "folder") && (
            <BranchActions
              row={row}
              toggle={() => {
                if (row.type === "vault") onToggleVault?.(row.vault.id)
                else onToggleFolder?.(row.key)
              }}
            />
          )}
          {(row?.type === "archived" || row?.type === "trashed") && (
            <>
              <DropdownMenuItem onClick={() => onOpenStored(row)}>
                <InfoIcon />
                {t("popup.main.viewDetails")}
              </DropdownMenuItem>
              {row.item.editable && (
                <RestoreAction row={row} onChanged={() => onChanged?.()} />
              )}
            </>
          )}
          {editableFolder && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setForm("create")}>
                <FolderPlusIcon />
                {t("popup.folders.sub")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setForm("rename")}>
                <PencilIcon />
                {t("popup.folders.rename")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() =>
                  setDeleting({ target: editableFolder, open: true })
                }
              >
                <Trash2Icon />
                {t("popup.folders.delete")}
              </DropdownMenuItem>
            </>
          )}
          {(row?.type === "login" || row?.type === "note") && (
            <EntryActions
              row={row}
              folders={folders}
              onNavigate={onNavigate}
              onChanged={onChanged}
              pick={setPicker}
              askDelete={() => setDeleting({ target: row, open: true })}
            />
          )}
        </DropdownMenuContent>
      </ContextMenu.Root>
      {picker && (
        <DestinationPicker picker={picker} close={() => setPicker(null)} />
      )}
      {form && editableFolder && (
        <FolderForm
          row={editableFolder}
          create={form === "create"}
          close={() => setForm(null)}
          onChanged={() => {
            if (form === "create" && !editableFolder.open)
              onToggleFolder?.(editableFolder.key)
            onChanged?.()
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          open={deleting.open}
          title={
            folder
              ? t("popup.folders.deleteTitle", { name: folder.path })
              : t("popup.detail.deleteTitle", { name: deleting.target.name })
          }
          description={
            folder
              ? t(
                  folder.hasSubfolders
                    ? "popup.folders.deleteParent"
                    : "popup.folders.deleteDescription",
                )
              : t("popup.detail.deleteDescription")
          }
          confirmLabel={t(
            folder ? "popup.folders.delete" : "popup.detail.moveToTrash",
          )}
          onClose={() => setDeleting({ ...deleting, open: false })}
          onConfirm={() => void remove(deleting.target)}
        />
      )}
    </>
  )
}
