import { ContextMenu } from "@base-ui/react/context-menu"
import {
  ArchiveRestoreIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  FolderPlusIcon,
  InfoIcon,
  ListFilterIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react"
import {
  type ReactElement,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { callBackground } from "@/background/api"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { notify } from "@/components/keyward/notify"
import { keepsFolders } from "@/components/keyward/vault-traits"
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"
import { useTrashActions } from "../detail/trash-actions"
import { FolderForm } from "../folder-form"
import type { View } from "../views"
import { EntryActions } from "./entry-actions"
import type { FolderRow } from "./folder-rows"
import { NewSubfolderContext } from "./folder-view"
import { GroupFilterContext, MY_VAULT, scopedFilters } from "./group-filter"
import type { ListRow } from "./item-list"
import { useUnarchive } from "./item-rows"
import {
  type DestinationActions,
  DestinationPicker,
  type Picker,
} from "./list-destinations"
import { type Entry, type EntryRow, entryOf } from "./use-row-selection"

type Target = EntryRow | (FolderRow & { folderId: string })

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
  selected,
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
  selected: Entry[]
  folders: DestinationActions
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
  const context = useContext(GroupFilterContext)
  const branch =
    row?.type === "folder" && row.icon === "folder" && row.canCreate
      ? row
      : null
  const account =
    row?.type === "vault" &&
    row.vault.status === "ready" &&
    keepsFolders(row.vault)
      ? row.vault
      : null
  const folderVault =
    account ??
    (branch && context?.vaults.find((vault) => vault.id === branch.vaultId))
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
        <NewSubfolderContext
          value={(parent) => {
            setRow(parent)
            setForm("create")
          }}
        >
          <ContextMenu.Trigger render={children} />
        </NewSubfolderContext>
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
          {folderVault && (
            <>
              <DropdownMenuSeparator />
              {onNavigate && (editableFolder || account) && (
                <DropdownMenuItem
                  onClick={() =>
                    onNavigate({
                      name: "add",
                      vaultId: folderVault.id,
                      folderId: editableFolder?.folderId,
                    })
                  }
                >
                  <PlusIcon />
                  {t("popup.main.add")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => setForm("create")}>
                <FolderPlusIcon />
                {t(branch ? "popup.folders.sub" : "popup.folders.create")}
              </DropdownMenuItem>
            </>
          )}
          {editableFolder && (
            <>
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
              selected={selected}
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
      {form && folderVault && (
        <FolderForm
          vaultId={folderVault.id}
          folders={folderVault.groups?.folders ?? []}
          parent={form === "create" ? branch?.path : undefined}
          rename={
            form === "rename" && editableFolder
              ? {
                  id: editableFolder.folderId,
                  name: editableFolder.path,
                  hasSubfolders: editableFolder.hasSubfolders,
                }
              : undefined
          }
          close={() => setForm(null)}
          onSaved={() => onChanged?.()}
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
