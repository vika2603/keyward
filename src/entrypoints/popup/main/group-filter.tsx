import {
  ChevronDownIcon,
  FolderCogIcon,
  FolderIcon,
  ListFilterIcon,
} from "lucide-react"
import { createContext, useContext, useState } from "react"
import type { VaultView } from "@/background/api"
import { vaultLabel } from "@/components/keyward/brand-icon"
import {
  folderSubtreeIds,
  nestedFolderChoices,
} from "@/components/keyward/folder-tree"
import { compareNames } from "@/components/keyward/format"
import { keepsFolders } from "@/components/keyward/vault-traits"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Toggle } from "@/components/ui/toggle"
import { type MessageKey, t } from "@/lib/i18n"
import type { ItemGrouping } from "@/lib/providers/types"
import { FolderManagerDialog } from "../folder-manager-dialog"

/** The account's own vault, as an owner beside its organizations. */
const MY_VAULT = "mine"
/** No folder, as a choice among the folders: for items in none, or a new login put in none. */
export const NO_FOLDER = "none"
const ALL = "all"

/**
 * A narrowing of one account's items to an owner, a folder and a collection, as Bitwarden's own
 * filters do; organizations, folders and collections are each account's own.
 */
interface GroupFilter {
  /** MY_VAULT or an organization ID. */
  owner: string | null
  /** A folder ID or NO_FOLDER. */
  folder: string | null
  collection: string | null
}

const NO_GROUP_FILTER: GroupFilter = {
  owner: null,
  folder: null,
  collection: null,
}

/** The group filters of the accounts in the list. */
export interface AccountFilters {
  /** Each account's choices, by vault ID; an account without any is not narrowed. */
  choices: Readonly<Record<string, GroupFilter>>
  /** The accounts whose pickers are shown. */
  shown: readonly string[]
}

export const NO_ACCOUNT_FILTERS: AccountFilters = { choices: {}, shown: [] }

type Part = "owner" | "collection"

function isFiltering(filter: GroupFilter | undefined): boolean {
  return Boolean(filter?.owner || filter?.folder || filter?.collection)
}

function fits(
  grouping: ItemGrouping | undefined,
  filter: GroupFilter,
  allowedFolders: ReadonlySet<string> | null,
) {
  if (!grouping) return false
  if (filter.owner === MY_VAULT && grouping.organizationId !== null)
    return false
  if (
    filter.owner &&
    filter.owner !== MY_VAULT &&
    grouping.organizationId !== filter.owner
  )
    return false
  if (filter.folder === NO_FOLDER && grouping.folderId !== null) return false
  if (
    allowedFolders &&
    (!grouping.folderId || !allowedFolders.has(grouping.folderId))
  )
    return false
  return (
    !filter.collection || grouping.collectionIds.includes(filter.collection)
  )
}

/** A vault with only the items its account's filter lets through. */
export function narrowed(
  vault: VaultView,
  filter: GroupFilter | undefined,
): VaultView {
  if (!filter || !isFiltering(filter)) return vault
  const folders = vault.groups?.folders ?? []
  // Resolve the whole subtree once per account, even when the vault has thousands of items.
  let allowedFolders: ReadonlySet<string> | null = null
  if (filter.folder && filter.folder !== NO_FOLDER) {
    // A folder removed in the manager or during sync must not leave an invisible filter.
    if (!folders.some((folder) => folder.id === filter.folder))
      return narrowed(vault, { ...filter, folder: null })
    allowedFolders = folderSubtreeIds(folders, filter.folder)
  }
  const matches = (item: { grouping?: ItemGrouping }) =>
    fits(item.grouping, filter, allowedFolders)
  return {
    ...vault,
    logins: vault.logins.filter(matches),
    notes: vault.notes?.filter(matches),
    trashed: vault.trashed?.filter(matches),
    archived: vault.archived?.filter(matches),
  }
}

interface GroupFilters {
  filters: AccountFilters
  /** The accounts as listed whole, before any filter: what the pickers choose from. */
  vaults: readonly VaultView[]
  onChange: (filters: AccountFilters) => void
  onChanged?: () => void
}

/** The list's account filters, for the buttons and pickers placed with each account. */
export const GroupFilterContext = createContext<GroupFilters | null>(null)

interface Choice {
  value: string
  label: string
}

/** An account's choices for one part of the filter; none when the account has nothing there. */
function choicesOf(vault: VaultView, part: Part): Choice[] {
  const groups = vault.groups
  if (!groups) return []
  const byName = (first: Choice, second: Choice) =>
    compareNames(first.label, second.label)
  if (part === "owner") {
    if (!groups.organizations.length) return []
    return [
      { value: MY_VAULT, label: t("popup.main.filter.myVault") },
      ...groups.organizations
        .map((organization) => ({
          value: organization.id,
          label: organization.name,
        }))
        .sort(byName),
    ]
  }
  const organizations = new Map(
    groups.organizations.map((organization) => [
      organization.id,
      organization.name,
    ]),
  )
  // Collections of different organizations may share a name; each says whose it is.
  const shared =
    new Set(groups.collections.map((collection) => collection.name)).size <
    groups.collections.length
  return groups.collections
    .map((collection) => ({
      value: collection.id,
      label: shared
        ? `${collection.name} · ${organizations.get(collection.organizationId) ?? ""}`
        : collection.name,
    }))
    .sort(byName)
}

const PART_TEXT: Record<Part, { name: MessageKey; all: MessageKey }> = {
  owner: {
    name: "popup.main.filter.vault",
    all: "popup.main.filter.allVaults",
  },
  collection: {
    name: "popup.main.filter.collection",
    all: "popup.main.filter.allCollections",
  },
}

/** Shows or hides an account's pickers; none for an account with nothing to filter by. */
export function GroupFilterButton({
  vaultId,
  size = "icon-xs",
}: {
  vaultId: string
  /** As tall as the controls beside it: a heading's, or the list header's. */
  size?: "icon-xs" | "icon-sm"
}) {
  const context = useContext(GroupFilterContext)
  if (!context) return null
  const { filters, vaults, onChange } = context
  const vault = vaults.find((candidate) => candidate.id === vaultId)
  if (
    !vault?.groups ||
    (!vault.groups.organizations.length && !vault.groups.collections.length)
  )
    return null
  const shown = filters.shown.includes(vaultId)
  const toggle = () => {
    if (!shown) {
      onChange({ ...filters, shown: [...filters.shown, vaultId] })
      return
    }
    // The folder stays visible and independent of the organization pickers.
    const { [vaultId]: previous, ...rest } = filters.choices
    onChange({
      choices: previous?.folder
        ? {
            ...rest,
            [vaultId]: { ...NO_GROUP_FILTER, folder: previous.folder },
          }
        : rest,
      shown: filters.shown.filter((id) => id !== vaultId),
    })
  }
  const label = t("popup.main.filter.toggleVault", { vault: vaultLabel(vault) })
  return (
    <Toggle
      size={size}
      className="text-muted-foreground"
      aria-label={label}
      title={label}
      pressed={shown}
      onPressedChange={toggle}
    >
      <ListFilterIcon />
    </Toggle>
  )
}

/** Only accounts with organizations or collections need the additional pickers. */
export function GroupFilterBar({ vaultId }: { vaultId: string }) {
  const context = useContext(GroupFilterContext)
  const vault = context?.vaults.find((candidate) => candidate.id === vaultId)
  if (!context || !vault || !context.filters.shown.includes(vaultId))
    return null
  const { filters, onChange } = context
  const filter = filters.choices[vaultId] ?? NO_GROUP_FILTER
  const parts = (["owner", "collection"] as const)
    .map((part) => ({ part, choices: choicesOf(vault, part) }))
    .filter(({ choices }) => choices.length > 0)

  if (!parts.length) return null
  const choose = (part: Part, value: string) =>
    onChange({
      ...filters,
      choices: {
        ...filters.choices,
        [vaultId]: { ...filter, [part]: value === ALL ? null : value },
      },
    })

  return (
    <div className="flex items-center gap-1.5 pb-2">
      {parts.map(({ part, choices }) => (
        <Select
          key={part}
          value={filter[part] ?? ALL}
          onValueChange={(next) => choose(part, next as string)}
          items={[{ value: ALL, label: t(PART_TEXT[part].name) }, ...choices]}
        >
          <SelectTrigger
            size="sm"
            className="min-w-0 flex-1 text-xs"
            aria-label={t(PART_TEXT[part].name)}
          >
            <SelectValue className="truncate" />
          </SelectTrigger>
          <SelectContent className="w-auto max-w-(--available-width) min-w-(--anchor-width)">
            <SelectGroup>
              <SelectItem value={ALL}>{t(PART_TEXT[part].all)}</SelectItem>
            </SelectGroup>
            <SelectSeparator />
            <SelectGroup>
              {choices.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  <span className="max-w-64 truncate">{choice.label}</span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      ))}
    </div>
  )
}

/** A direct route to one account's folders, independent of item kind or organization. */
export function FolderMenu({
  vaultId,
  multiple = false,
}: {
  vaultId: string
  multiple?: boolean
}) {
  const context = useContext(GroupFilterContext)
  const [manage, setManage] = useState(false)
  const [open, setOpen] = useState(false)
  const vault = context?.vaults.find((candidate) => candidate.id === vaultId)
  if (!context || !vault || !keepsFolders(vault)) return null
  const { filters, onChange, onChanged } = context
  const filter = filters.choices[vaultId] ?? NO_GROUP_FILTER
  const folders = vault.groups?.folders ?? []
  const selected =
    filter.folder === NO_FOLDER
      ? t("popup.main.filter.noFolder")
      : folders.find((folder) => folder.id === filter.folder)?.name
  const label = selected ?? t("popup.folders.title")
  const choose = (value: string) =>
    onChange({
      ...filters,
      choices: {
        ...filters.choices,
        [vaultId]: { ...filter, folder: value === ALL ? null : value },
      },
    })
  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger
          title={label}
          aria-label={multiple ? `${label} · ${vaultLabel(vault)}` : label}
          className="inline-flex h-7 min-w-0 max-w-36 items-center gap-1.5 rounded-md px-1 text-sm font-medium text-muted-foreground outline-none hover:text-brand-ink focus-visible:ring-2 focus-visible:ring-ring aria-expanded:text-brand-ink data-filtered:text-brand-ink"
          data-filtered={selected ? "" : undefined}
        >
          <FolderIcon className="size-4 shrink-0" />
          <span className="truncate">{label}</span>
          <ChevronDownIcon className="size-3.5 shrink-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-56 max-w-(--available-width)"
        >
          <DropdownMenuRadioGroup
            value={selected ? filter.folder : ALL}
            onValueChange={choose}
          >
            <DropdownMenuRadioItem value={ALL} closeOnClick>
              {t("popup.main.filter.allFolders")}
            </DropdownMenuRadioItem>
            {open &&
              nestedFolderChoices(folders).map((folder) => (
                <DropdownMenuRadioItem
                  key={folder.id}
                  value={folder.id}
                  closeOnClick
                  aria-label={folder.name}
                  title={folder.name}
                >
                  <span
                    className="truncate"
                    style={{ paddingLeft: Math.min(folder.depth, 6) * 14 }}
                  >
                    {folder.leafName}
                  </span>
                </DropdownMenuRadioItem>
              ))}
            <DropdownMenuRadioItem value={NO_FOLDER} closeOnClick>
              {t("popup.main.filter.noFolder")}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setManage(true)}>
            <FolderCogIcon />
            {t("popup.folders.manage")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <FolderManagerDialog
        open={manage}
        onOpenChange={setManage}
        vaultId={vaultId}
        folders={folders}
        onChanged={() => onChanged?.()}
      />
    </>
  )
}
