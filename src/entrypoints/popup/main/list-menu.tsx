import { ContextMenu } from "@base-ui/react/context-menu"
import * as Icons from "lucide-react"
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
import * as Menu from "@/components/ui/dropdown-menu"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"
import { FolderForm } from "../folder-form"
import { useRecovery } from "../recovery-actions"
import type { View } from "../views"
import { MY_VAULT, scopedFilters } from "./account-filters"
import { EntryActions } from "./entry-actions"
import type { FolderRow } from "./folder-rows"
import { NewSubfolderContext } from "./folder-view"
import { GroupFilterContext } from "./group-filter"
import { itemView, type ListRow } from "./item-list"
import { moveFocusOffRow } from "./item-rows"
import {
  type DestinationActions,
  DestinationPicker,
  type Picker,
} from "./list-destinations"
import { listedItemKey } from "./list-place"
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
  const archived = row.type === "archived"
  const vaultId = row.vault.id
  const itemId = row.item.id
  const { perform } = useRecovery({
    vaultId,
    itemId,
    name: archived ? row.item.name : row.name,
    onDone: () => {
      if (archived) moveFocusOffRow(listedItemKey(vaultId, itemId))
      onChanged()
    },
  })
  return Menu.action(
    Icons.ArchiveRestore,
    t(archived ? "popup.archive.unarchive" : "popup.trash.restore"),
    () => void perform(archived ? "unarchive" : "restore"),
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
        <Menu.Item onClick={choose}>
          {row.type === "vault" ? <Icons.Users /> : <Icons.ListFilter />}
          {t(
            row.type === "vault" ? "popup.main.filter.only" : labels[row.icon],
          )}
        </Menu.Item>
      )}
      {canToggle && (
        <Menu.Item onClick={toggle}>
          {row.open ? <Icons.ChevronDown /> : <Icons.ChevronRight />}
          {t(
            row.open
              ? "popup.main.filter.collapse"
              : "popup.main.filter.expand",
          )}
        </Menu.Item>
      )}
      {row.type === "folder" &&
        !canFilter &&
        Menu.action(
          Icons.Copy,
          t("popup.main.filter.copyPath"),
          () =>
            void run(async () => {
              await callBackground("popup.copyText", { text: row.path })
            }),
        )}
    </>
  )
}

/** One menu per virtual list. Resolve the row once, before scrolling can recycle its element. */
export function ListMenu(props: {
  rows: readonly ListRow[]
  selected: Entry[]
  folders: DestinationActions
  open: boolean
  onNavigate: (view: View) => void
  onChanged: () => void
  onToggleFolder?: (key: string) => void
  onToggleVault?: (id: string) => void
  onHighlight: (row: ListRow | null) => void
  children: ReactElement
}) {
  // A mouse-opened menu must not refocus its row on dismissal, even when dismissed with Escape.
  const keyboardMenu = useRef(false)
  const actions = useRef<ContextMenu.Root.Actions>(null)
  useLayoutEffect(() => {
    if (!props.open) return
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
  }, [props.open])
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
      props.onChanged()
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
          if (!nextOpen) return props.onHighlight(null)
          const target = details.event.target
          const index =
            target instanceof Element
              ? target.closest<HTMLElement>("[data-index]")?.dataset.index
              : undefined
          const item = props.rows[Number(index)]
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
          props.onHighlight(item)
        }}
      >
        <NewSubfolderContext
          value={(parent) => {
            setRow(parent)
            setForm("create")
          }}
        >
          <ContextMenu.Trigger render={props.children} />
        </NewSubfolderContext>
        <Menu.Content
          className="w-auto min-w-44"
          finalFocus={() => keyboardMenu.current}
          side="right"
          sideOffset={3}
        >
          {(row?.type === "vault" || row?.type === "folder") && (
            <BranchActions
              row={row}
              toggle={() => {
                if (row.type === "vault") props.onToggleVault?.(row.vault.id)
                else props.onToggleFolder?.(row.key)
              }}
            />
          )}
          {(row?.type === "archived" || row?.type === "trashed") && (
            <>
              {Menu.action(Icons.Info, t("popup.main.viewDetails"), () =>
                props.onNavigate(itemView(row)),
              )}
              {row.item.editable && (
                <RestoreAction row={row} onChanged={props.onChanged} />
              )}
            </>
          )}
          {folderVault && (
            <>
              <Menu.Separator />
              {(editableFolder || account) &&
                Menu.action(Icons.Plus, t("popup.main.add"), () =>
                  props.onNavigate({
                    name: "add",
                    vaultId: folderVault.id,
                    folderId: editableFolder?.folderId,
                  }),
                )}
              {Menu.action(
                Icons.FolderPlus,
                t(branch ? "popup.folders.sub" : "popup.folders.create"),
                () => setForm("create"),
              )}
            </>
          )}
          {editableFolder && (
            <>
              {Menu.action(Icons.Pencil, t("popup.folders.rename"), () =>
                setForm("rename"),
              )}
              <Menu.Separator />
              {Menu.action(
                Icons.Trash2,
                t("popup.folders.delete"),
                () => setDeleting({ target: editableFolder, open: true }),
                { variant: "destructive" },
              )}
            </>
          )}
          {(row?.type === "login" || row?.type === "note") && (
            <EntryActions
              selected={props.selected}
              row={row}
              folders={props.folders}
              onNavigate={props.onNavigate}
              onChanged={props.onChanged}
              pick={setPicker}
              askDelete={() => setDeleting({ target: row, open: true })}
            />
          )}
        </Menu.Content>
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
          onSaved={props.onChanged}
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
