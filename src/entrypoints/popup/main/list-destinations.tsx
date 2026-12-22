import { FolderIcon, LayersIcon } from "lucide-react"
import { useContext, useState } from "react"
import { callBackground } from "@/background/api"
import { nestedFolderChoices } from "@/components/keyward/folder-tree"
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
import type { VaultGroups } from "@/lib/providers/types"
import type { FolderRow } from "./folder-rows"
import { GroupFilterContext } from "./group-filter"
import type { useFolderDrag } from "./use-folder-drag"
import { type EntryRow, entryOf } from "./use-row-selection"

type Choice = { id: string | null; name: string }
export type Picker = {
  title: string
  kind: "folder" | "collection"
  choices: Choice[]
  choose: (choice: Choice) => void
}
export type DestinationActions = Pick<
  ReturnType<typeof useFolderDrag>,
  "move" | "askCollection"
>

export function destinations(
  row: EntryRow,
  folders: DestinationActions,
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
  const organization = groups.organizations.find(
    (candidate) => candidate.id === grouping.organizationId,
  )
  if (!organization) return result
  const collections = groups.collections.filter(
    (collection) => collection.organizationId === organization.id,
  )
  const assigned = collections.filter((collection) =>
    grouping.collectionIds.includes(collection.id),
  )
  for (const action of ["add", "remove"] as const) {
    const remove = action === "remove"
    // An organization item must stay in at least one visible collection.
    if (remove && assigned.length < 2) continue
    const options = collections.filter(
      (collection) =>
        !collection.readOnly &&
        grouping.collectionIds.includes(collection.id) === remove,
    )
    if (!options.length) continue
    result.push({
      title: t(remove ? "popup.collections.remove" : "popup.collections.add"),
      kind: "collection",
      choices: nestedFolderChoices(options),
      choose: ({ id, name }) => {
        if (id)
          folders.askCollection(
            [entry],
            id,
            `${organization.name}/${name}`,
            remove,
          )
      },
    })
  }
  return result
}

/** Keep long paths inside the popup, even when the menu opened against its right edge. */
export function DestinationPicker({
  picker,
  close,
}: {
  picker: Picker
  close: () => void
}) {
  const [search, setSearch] = useState("")
  const Icon = picker.kind === "folder" ? FolderIcon : LayersIcon
  const query = search.trim().toLocaleLowerCase()
  const options = picker.choices.filter((choice) =>
    choice.name.toLocaleLowerCase().includes(query),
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
            onChange={(event) => setSearch(event.target.value)}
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

export function FolderForm({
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
            onChange={(event) => setName(event.target.value)}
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
