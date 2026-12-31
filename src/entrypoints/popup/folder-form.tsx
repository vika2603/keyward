import { useContext, useState } from "react"
import { callBackground } from "@/background/api"
import { folderPathInput } from "@/components/keyward/folder-tree"
import { Button } from "@/components/ui/button"
import * as Dialog from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"
import type { Folder } from "@/lib/providers/types"
import { FolderPicker } from "./folder-picker"
import { FolderCreatedContext } from "./navigation-context"

export function FolderForm(props: {
  vaultId: string
  folders: readonly Folder[]
  parent?: string
  rename?: Folder & { hasSubfolders: boolean }
  close: () => void
  onSaved: (folder: Folder) => void
}) {
  const { parent, rename } = props
  const [name, setName] = useState(rename?.name ?? "")
  const { busy, run } = useAction()
  const created = useContext(FolderCreatedContext)
  const [parentId, setParentId] = useState<string | null>(null)
  const prefix =
    parent ?? props.folders.find((folder) => folder.id === parentId)?.name
  const createTitle = parent ? "popup.folders.sub" : "popup.folders.create"
  const title = t(rename ? "popup.folders.rename" : createTitle)
  const { path, valid, duplicate } = folderPathInput(
    props.folders,
    prefix ? `${prefix}/${name}` : name,
    rename?.id,
  )
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) props.close()
      }}
    >
      <Dialog.Content className="max-w-[330px] gap-3">
        <Dialog.Header>
          <Dialog.Title className="pr-6 text-sm [overflow-wrap:anywhere]">
            {title}
          </Dialog.Title>
        </Dialog.Header>
        <form
          className="grid min-w-0 gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            event.stopPropagation()
            if (!valid) return
            void run(async () => {
              let folder: Folder
              if (rename) {
                await callBackground("popup.renameFolder", {
                  vaultId: props.vaultId,
                  folderId: rename.id,
                  name: path,
                })
                folder = { id: rename.id, name: path }
              } else {
                folder = await callBackground("popup.createFolder", {
                  vaultId: props.vaultId,
                  name: path,
                })
              }
              if (!rename) created?.(props.vaultId, folder.id)
              props.close()
              props.onSaved(folder)
            })
          }}
        >
          {parent && (
            <div className="truncate" title={parent}>
              {parent}/
            </div>
          )}
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-label={title}
            placeholder={
              parent || rename ? undefined : t("popup.folders.newPlaceholder")
            }
            autoComplete="off"
            readOnly={busy}
          />
          {!parent && !rename && props.folders.length > 0 && (
            <div className="grid gap-1.5">
              <span className="text-xs text-muted-foreground">
                {t("popup.folders.parent")}
              </span>
              <FolderPicker
                label={t("popup.folders.parent")}
                empty={t("popup.folders.root")}
                folders={props.folders}
                value={parentId}
                onChange={setParentId}
              />
            </div>
          )}
          {duplicate && (
            <p className="text-destructive">{t("popup.folders.duplicate")}</p>
          )}
          {rename?.hasSubfolders && <p>{t("popup.folders.parentRename")}</p>}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={props.close}
            >
              {t("popup.cancel")}
            </Button>
            <Button type="submit" disabled={!valid || busy}>
              {t(rename ? "popup.folders.save" : "popup.folders.create")}
            </Button>
          </div>
        </form>
      </Dialog.Content>
    </Dialog.Root>
  )
}
