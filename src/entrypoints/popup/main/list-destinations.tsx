import { FolderIcon, FolderPlusIcon, LayersIcon } from "lucide-react"
import { useState } from "react"
import { nestedFolderChoices } from "@/components/keyward/folder-tree"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { t } from "@/lib/i18n"
import type { VaultGroups } from "@/lib/providers/types"
import { FolderForm } from "../folder-form"
import type { useFolderDrag } from "./use-folder-drag"
import { type Entry, type EntryRow, entryOf } from "./use-row-selection"

type Choice = { id: string | null; name: string }
export type Picker = {
  title: string
  kind: "folder" | "collection"
  createIn?: { vaultId: string; folders: VaultGroups["folders"] }
  choices: Choice[]
  choose: (choice: Choice) => void
}
export type DestinationActions = Pick<
  ReturnType<typeof useFolderDrag>,
  "move" | "askCollection" | "setFavorites"
>

export function destinations(
  row: EntryRow,
  folders: DestinationActions,
  groups: VaultGroups | null,
  selected?: Entry[],
): Picker[] {
  if (!groups) return []
  const entry = entryOf(row)
  const { grouping } = entry
  const items = selected ?? [entry]
  const origins = new Set(items.map((item) => item.grouping?.folderId ?? null))
  const result: Picker[] = []
  const choices: Choice[] = nestedFolderChoices(groups.folders).filter(
    (folder) => origins.size > 1 || !origins.has(folder.id),
  )
  if (origins.size > 1 || !origins.has(null))
    choices.unshift({ id: null, name: t("popup.main.filter.noFolder") })
  result.push({
    title: selected
      ? t("popup.folders.moveMany", { count: items.length })
      : t("popup.folders.move"),
    kind: "folder",
    createIn: { vaultId: entry.vaultId, folders: groups.folders },
    choices,
    choose: ({ id, name }) => void folders.move(items, id, name),
  })
  if (selected || !grouping?.organizationId || grouping.collectionReadOnly)
    return result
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
  const [creating, setCreating] = useState(false)
  if (creating && picker.createIn)
    return (
      <FolderForm
        {...picker.createIn}
        close={() => setCreating(false)}
        onSaved={(folder) => {
          close()
          picker.choose(folder)
        }}
      />
    )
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
          {!options.length && query && (
            <p className="px-2 text-muted-foreground [overflow-wrap:anywhere]">
              {t("popup.main.noMatches")}
            </p>
          )}
        </div>
        {picker.createIn && (
          <Button
            type="button"
            variant="outline"
            onClick={() => setCreating(true)}
          >
            <FolderPlusIcon />
            {t("popup.folders.create")}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  )
}
