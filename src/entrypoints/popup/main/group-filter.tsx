import {
  Building2Icon,
  ChevronDownIcon,
  FolderCogIcon,
  FolderIcon,
  FolderPlusIcon,
  LayersIcon,
  ListFilterIcon,
  LockIcon,
  type LucideIcon,
  UsersIcon,
  XIcon,
} from "lucide-react"
import { createContext, Fragment, useContext, useState } from "react"
import type { VaultView } from "@/background/api"
import { vaultLabel } from "@/components/keyward/brand-icon"
import { folderSubtreeIds, menuPaths } from "@/components/keyward/folder-tree"
import { compareNames } from "@/components/keyward/format"
import { keepsFolders } from "@/components/keyward/vault-traits"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Toggle } from "@/components/ui/toggle"
import { t } from "@/lib/i18n"
import type { ItemGrouping } from "@/lib/providers/types"
import { FolderForm } from "../folder-form"
import { FolderManagerDialog } from "../folder-manager-dialog"
import { FolderPath } from "../folder-path"
import { FolderCreatedContext } from "../navigation-context"

/** The account's own vault, as an owner beside its organizations. */
export const MY_VAULT = "mine"
/** No folder, as a choice among the folders: for items in none, or a new login put in none. */
export const NO_FOLDER = "none"
const ALL = "all"

/**
 * A narrowing of one account's items to an owner, a folder and a collection, as Bitwarden's own
 * filters do; organizations, folders and collections are each account's own.
 */
export interface GroupFilter {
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
  accountId?: string
  /** Each account's choices, by vault ID; an account without any is not narrowed. */
  choices: Readonly<Record<string, GroupFilter>>
  /** The accounts whose pickers are shown. */
  shown: readonly string[]
}

export const NO_ACCOUNT_FILTERS: AccountFilters = { choices: {}, shown: [] }

export function isFiltering(filter: GroupFilter | undefined): boolean {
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

/** Use the same valid choices for the controls and the results after a sync. */
export function validFilter(
  vault: VaultView,
  filter = NO_GROUP_FILTER,
): GroupFilter {
  const { groups } = vault
  if (!groups || !isFiltering(filter)) return NO_GROUP_FILTER
  const ownerExists =
    filter.owner === MY_VAULT
      ? groups.organizations.length > 0
      : groups.organizations.some((org) => org.id === filter.owner)
  const owner = ownerExists ? filter.owner : null
  const folderExists =
    filter.folder === NO_FOLDER ||
    groups.folders.some((folder) => folder.id === filter.folder)
  const collection = groups.collections.find(
    (entry) =>
      entry.id === filter.collection &&
      (!owner || entry.organizationId === owner),
  )
  return {
    owner,
    folder: folderExists ? filter.folder : null,
    collection: collection?.id ?? null,
  }
}

export function scopedFilters(
  accountId?: string,
  choice?: Partial<GroupFilter>,
): AccountFilters {
  if (!accountId || !choice) return { ...NO_ACCOUNT_FILTERS, accountId }
  return {
    accountId,
    choices: { [accountId]: { ...NO_GROUP_FILTER, ...choice } },
    shown: [accountId],
  }
}

function FilterTrigger({
  icon: Icon,
  label,
  title = label,
  accessibleLabel = label,
  active,
}: {
  icon?: LucideIcon
  label: string
  title?: string
  accessibleLabel?: string
  active: boolean
}) {
  return (
    <DropdownMenuTrigger
      className="inline-flex h-7 min-w-0 max-w-44 items-center gap-1.5 rounded-md pr-[7px] pl-1 text-sm font-medium text-muted-foreground outline-none hover:text-brand-ink focus-visible:ring-2 focus-visible:ring-ring aria-expanded:text-brand-ink data-filtered:text-brand-ink"
      aria-label={accessibleLabel}
      title={title}
      data-filtered={active ? "" : undefined}
    >
      {Icon && <Icon className="size-4 shrink-0" />}
      {active &&
      (Icon === FolderIcon || Icon === LayersIcon) &&
      label.includes("/") ? (
        <FolderPath label={label} />
      ) : (
        <span
          className={
            !active && Icon === FolderIcon
              ? "truncate @max-[370px]/items:sr-only"
              : "truncate"
          }
        >
          {label}
        </span>
      )}
      <ChevronDownIcon className="size-3.5 shrink-0" />
    </DropdownMenuTrigger>
  )
}

export function AccountPicker({
  accounts,
  account,
  onSelect,
}: {
  accounts: readonly VaultView[]
  account?: VaultView
  onSelect: (id?: string) => void
}) {
  const all = t("popup.main.filter.accounts")
  const label = account ? vaultLabel(account) : all
  const server = account?.labelLines?.[1]
  const uniqueServer =
    server &&
    !accounts.some(
      (vault) => vault.id !== account?.id && vault.labelLines?.[1] === server,
    )
  return (
    <DropdownMenu>
      <FilterTrigger
        icon={account ? undefined : UsersIcon}
        label={uniqueServer ? server : label}
        title={label}
        accessibleLabel={t("popup.main.filter.account")}
        active={Boolean(account)}
      />
      <DropdownMenuContent align="end" className="w-auto min-w-48 max-w-80">
        <DropdownMenuRadioGroup
          value={account?.id ?? ALL}
          onValueChange={(value) => onSelect(value === ALL ? undefined : value)}
        >
          <DropdownMenuRadioItem value={ALL} closeOnClick>
            {all}
          </DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          {accounts.map((vault) => (
            <DropdownMenuRadioItem key={vault.id} value={vault.id} closeOnClick>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {vault.labelLines?.[1] ?? vaultLabel(vault)}
                {vault.labelLines?.[1] && (
                  <span className="block text-xs text-muted-foreground">
                    {vault.labelLines[0]}
                  </span>
                )}
              </span>
              {vault.status === "locked" && <LockIcon className="ml-auto" />}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A vault with only the items its account's filter lets through. */
export function narrowed(
  vault: VaultView,
  filter: GroupFilter | undefined,
): VaultView {
  if (!filter || !isFiltering(filter)) return vault
  const active = validFilter(vault, filter)
  if (!isFiltering(active)) return vault
  const folders = vault.groups?.folders ?? []
  // Resolve the whole subtree once per account, even when the vault has thousands of items.
  let allowedFolders: ReadonlySet<string> | null = null
  if (active.folder && active.folder !== NO_FOLDER)
    allowedFolders = folderSubtreeIds(folders, active.folder)
  const matches = (item: { grouping?: ItemGrouping }) =>
    fits(item.grouping, active, allowedFolders)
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

/** The owner and collection are one choice, so they cannot contradict each other. */
function VaultMenu({
  vault,
  filter,
  onChoose,
}: {
  vault: VaultView
  filter: GroupFilter
  onChoose: (next: GroupFilter) => void
}) {
  const [open, setOpen] = useState(false)
  const groups = vault.groups
  if (!groups || (!groups.organizations.length && !groups.collections.length))
    return null
  const mine = t("popup.main.filter.myVault")
  const all = t("popup.main.filter.allVaults")
  const selected = groups.collections.find(
    (entry) => entry.id === filter.collection,
  )
  const owner = groups.organizations.find((entry) => entry.id === filter.owner)
  const name =
    selected?.name ?? owner?.name ?? (filter.owner === MY_VAULT ? mine : all)
  const byName = (a: { name: string }, b: { name: string }) =>
    compareNames(a.name, b.name)
  const choices = open ? groups.organizations.toSorted(byName) : []
  const byOrganization = Map.groupBy(
    open ? groups.collections : [],
    (collection) => collection.organizationId,
  )
  const choose = (value: string) => {
    const collection = groups.collections.find(
      (entry) => value === `collection:${entry.id}`,
    )
    onChoose({
      folder: filter.folder,
      owner: collection?.organizationId ?? (value === ALL ? null : value),
      collection: collection?.id ?? null,
    })
  }
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <FilterTrigger
        icon={selected ? LayersIcon : Building2Icon}
        label={name}
        title={selected && owner ? `${owner.name} / ${name}` : name}
        active={Boolean(filter.owner || selected)}
      />
      <DropdownMenuContent
        align="end"
        className="w-64 max-w-(--available-width)"
      >
        <DropdownMenuRadioGroup
          value={selected ? `collection:${selected.id}` : (filter.owner ?? ALL)}
          onValueChange={choose}
        >
          <DropdownMenuRadioItem value={ALL} closeOnClick>
            {all}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value={MY_VAULT} closeOnClick>
            {mine}
          </DropdownMenuRadioItem>
          {choices.map((org) => (
            <Fragment key={org.id}>
              <DropdownMenuSeparator />
              <DropdownMenuRadioItem value={org.id} closeOnClick>
                <Building2Icon />
                <span className="truncate">{org.name}</span>
              </DropdownMenuRadioItem>
              {menuPaths(byOrganization.get(org.id) ?? []).map((collection) => (
                <DropdownMenuRadioItem
                  key={collection.id}
                  value={`collection:${collection.id}`}
                  closeOnClick
                  aria-label={`${org.name}/${collection.name}`}
                  title={`${org.name}/${collection.name}`}
                >
                  <LayersIcon
                    style={{
                      marginLeft: 12 + Math.min(collection.depth, 6) * 14,
                    }}
                  />
                  <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
                    {collection.displayName}
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </Fragment>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** One compact control reveals the account's folder, owner and collection together. */
export function GroupFilterButton({
  vaultId,
  compact,
}: {
  vaultId: string
  compact: boolean
}) {
  const context = useContext(GroupFilterContext)
  const vault = context?.vaults.find((candidate) => candidate.id === vaultId)
  if (!context || !vault || !keepsFolders(vault)) return null
  const { filters, onChange } = context
  const shown = filters.shown.includes(vaultId)
  if (
    !compact &&
    !shown &&
    !vault.groups?.organizations.length &&
    !vault.groups?.collections.length
  )
    return <FolderMenu vaultId={vaultId} />
  const toggle = () =>
    onChange(
      shown
        ? scopedFilters(filters.accountId)
        : { ...filters, shown: [vaultId] },
    )
  const label = t("popup.main.filter.toggleVault", { vault: vaultLabel(vault) })
  return (
    <Toggle
      size="icon-sm"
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

export function GroupFilterBar({ vaultId }: { vaultId: string }) {
  const context = useContext(GroupFilterContext)
  const vault = context?.vaults.find((candidate) => candidate.id === vaultId)
  if (!context || !vault || !context.filters.shown.includes(vaultId))
    return null
  const { filters, onChange } = context
  const filter = validFilter(vault, filters.choices[vaultId])
  return (
    <div className="flex items-center gap-1 pb-2">
      <FolderMenu vaultId={vaultId} />
      <VaultMenu
        vault={vault}
        filter={filter}
        onChoose={(next) =>
          onChange({ ...filters, choices: { [vaultId]: next } })
        }
      />
      {isFiltering(filter) && (
        <Button
          size="icon-xs"
          variant="ghost"
          className="ml-auto shrink-0 text-muted-foreground"
          title={t("popup.main.filter.clear")}
          aria-label={t("popup.main.filter.clear")}
          onClick={() => onChange(scopedFilters(filters.accountId))}
        >
          <XIcon />
        </Button>
      )}
    </div>
  )
}

/** A direct route to one account's folders, independent of item kind or organization. */
function FolderMenu({ vaultId }: { vaultId: string }) {
  const context = useContext(GroupFilterContext)
  const [creating, setCreating] = useState(false)
  const created = useContext(FolderCreatedContext)
  const [manage, setManage] = useState(false)
  const [open, setOpen] = useState(false)
  const vault = context?.vaults.find((candidate) => candidate.id === vaultId)
  if (!context || !vault || !keepsFolders(vault)) return null
  const { filters, onChange, onChanged } = context
  const filter = validFilter(vault, filters.choices[vaultId])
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
        <FilterTrigger
          icon={FolderIcon}
          label={label}
          active={Boolean(selected)}
        />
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
              menuPaths(folders).map((folder) => (
                <DropdownMenuRadioItem
                  key={folder.id}
                  value={folder.id}
                  closeOnClick
                  aria-label={folder.name}
                  title={folder.name}
                >
                  <span
                    className="min-w-0 whitespace-normal [overflow-wrap:anywhere]"
                    style={{ paddingLeft: Math.min(folder.depth, 6) * 14 }}
                  >
                    {folder.displayName}
                  </span>
                </DropdownMenuRadioItem>
              ))}
            <DropdownMenuRadioItem value={NO_FOLDER} closeOnClick>
              {t("popup.main.filter.noFolder")}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setCreating(true)}>
            <FolderPlusIcon />
            {t("popup.folders.create")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setManage(true)}>
            <FolderCogIcon />
            {t("popup.folders.manage")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {creating && (
        <FolderForm
          vaultId={vaultId}
          folders={folders}
          close={() => setCreating(false)}
          onSaved={() => onChanged?.()}
        />
      )}
      <FolderManagerDialog
        open={manage}
        onOpenChange={setManage}
        onCreated={(id) => created?.(vaultId, id)}
        vaultId={vaultId}
        folders={folders}
        onChanged={() => onChanged?.()}
      />
    </>
  )
}
