import {
  CheckIcon,
  FolderPlusIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { callBackground } from "@/background/api"
import { BusyButton } from "@/components/keyward/busy-button"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import {
  folderPathInput,
  nestedFolderChoices,
} from "@/components/keyward/folder-tree"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"
import type { Folder } from "@/lib/providers/types"

/** Create, rename, and delete Bitwarden folders (with `/` nesting support) inside the popup. */
export function FolderManagerDialog({
  open,
  onOpenChange,
  vaultId,
  folders,
  onChanged,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  vaultId: string
  folders: readonly Folder[]
  onCreated?: (id: string) => void
  onChanged: () => void
}) {
  const lastCreated = useRef<string | null>(null)
  const [newName, setNewName] = useState("")
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState("")
  /** The running action, as `create`, `rename:<id>` or `remove:<id>`; its button shows the run. */
  const [runningKey, setRunningKey] = useState<string | null>(null)
  const { busy, run } = useAction()
  const [askingToDelete, setAskingToDelete] = useState(false)
  /** The folder the confirmation asks about; kept while it fades out. */
  const [deleting, setDeleting] = useState<Folder | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const focusNameWhenDone = useRef(false)

  // A created folder clears the name, which disables the create button, and a deleted one takes its
  // row away: either loses the focus, which the name field takes back unless the dialog closed.
  useEffect(() => {
    if (busy || !focusNameWhenDone.current) return
    focusNameWhenDone.current = false
    if (open) nameRef.current?.focus()
  }, [busy, open])

  const creating = folderPathInput(folders, newName)
  const editing = folderPathInput(folders, editingName, editingId ?? undefined)
  const choices = open ? nestedFolderChoices(folders) : []

  const runAction = (key: string, task: () => Promise<void>) =>
    run(async () => {
      setRunningKey(key)
      try {
        await task()
        onChanged()
      } finally {
        setRunningKey(null)
      }
    })

  const create = () => {
    if (!creating.valid) return
    void runAction("create", async () => {
      const created = await callBackground("popup.createFolder", {
        vaultId,
        name: creating.path,
      })
      lastCreated.current = created?.id ?? null
      setNewName("")
      focusNameWhenDone.current = true
    })
  }

  const rename = (folderId: string) => {
    if (!editing.valid) return
    void runAction(`rename:${folderId}`, async () => {
      await callBackground("popup.renameFolder", {
        vaultId,
        folderId,
        name: editing.path,
      })
      setEditingId(null)
    })
  }

  const remove = (folderId: string) => {
    void runAction(`remove:${folderId}`, async () => {
      await callBackground("popup.deleteFolder", { vaultId, folderId })
      if (editingId === folderId) setEditingId(null)
      focusNameWhenDone.current = true
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) {
          const id = lastCreated.current
          lastCreated.current = null
          if (id && folders.some((folder) => folder.id === id)) onCreated?.(id)
        }
      }}
    >
      <DialogContent className="max-w-[330px] gap-3 p-4">
        <DialogHeader>
          <DialogTitle className="text-sm">
            {t("popup.folders.title")}
          </DialogTitle>
        </DialogHeader>
        <form
          className="flex gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            create()
          }}
        >
          <Input
            ref={nameRef}
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            placeholder={t("popup.folders.newPlaceholder")}
            aria-label={t("popup.folders.newPlaceholder")}
            readOnly={busy}
            autoComplete="off"
          />
          <BusyButton
            type="submit"
            size="icon"
            busy={runningKey === "create"}
            disabled={busy || !creating.valid}
            icon={<PlusIcon />}
            aria-label={t("popup.folders.create")}
            title={t("popup.folders.create")}
          />
        </form>
        {(creating.duplicate || (editingId && editing.duplicate)) && (
          <p className="text-xs text-destructive">
            {t("popup.folders.duplicate")}
          </p>
        )}
        <div className="flex max-h-56 flex-col gap-1 overflow-y-auto">
          {choices.length === 0 ? (
            <p className="py-2 text-xs text-muted-foreground">
              {t("popup.folders.empty")}
            </p>
          ) : (
            choices.map((folder) =>
              editingId === folder.id ? (
                <form
                  key={folder.id}
                  className="flex items-center gap-1"
                  onSubmit={(event) => {
                    event.preventDefault()
                    rename(folder.id)
                  }}
                >
                  <Input
                    value={editingName}
                    onChange={(event) => setEditingName(event.target.value)}
                    readOnly={busy}
                    className="h-8 text-xs"
                    autoFocus
                  />
                  <BusyButton
                    type="submit"
                    variant="ghost"
                    size="icon-xs"
                    busy={runningKey === `rename:${folder.id}`}
                    disabled={busy || !editing.valid}
                    icon={<CheckIcon />}
                    aria-label={t("popup.folders.save")}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={busy}
                    aria-label={t("popup.cancel")}
                    onClick={() => setEditingId(null)}
                  >
                    <XIcon />
                  </Button>
                </form>
              ) : (
                <div
                  key={folder.id}
                  className="flex items-center gap-1 rounded-md px-2 py-1 hover:bg-muted/60"
                >
                  <span
                    className="min-w-0 flex-1 truncate text-xs"
                    title={folder.name}
                  >
                    {folder.label}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={busy}
                    aria-label={t("popup.folders.sub")}
                    title={t("popup.folders.sub")}
                    onClick={() => {
                      setNewName(`${folder.name}/`)
                      nameRef.current?.focus()
                    }}
                  >
                    <FolderPlusIcon />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={busy}
                    aria-label={t("popup.folders.rename")}
                    title={t("popup.folders.rename")}
                    onClick={() => {
                      setEditingId(folder.id)
                      setEditingName(folder.name)
                    }}
                  >
                    <PencilIcon />
                  </Button>
                  <BusyButton
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    busy={runningKey === `remove:${folder.id}`}
                    disabled={busy}
                    icon={<Trash2Icon />}
                    aria-label={t("popup.folders.delete")}
                    title={t("popup.folders.delete")}
                    onClick={() => {
                      setDeleting(folder)
                      setAskingToDelete(true)
                    }}
                  />
                </div>
              ),
            )
          )}
        </div>
        <ConfirmDialog
          open={askingToDelete}
          title={t("popup.folders.deleteTitle", { name: deleting?.name ?? "" })}
          description={t("popup.folders.deleteDescription")}
          confirmLabel={t("popup.folders.delete")}
          onClose={() => setAskingToDelete(false)}
          onConfirm={() => {
            if (deleting) remove(deleting.id)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
