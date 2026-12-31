import type { LucideIcon } from "lucide-react"
import * as Icons from "lucide-react"
import { createContext, Fragment, useContext, useState } from "react"
import type { VaultView } from "@/background/api"
import { vaultLabel } from "@/components/keyward/brand-icon"
import { menuPaths } from "@/components/keyward/folder-tree"
import { compareNames } from "@/components/keyward/format"
import { keepsFolders } from "@/components/keyward/vault-traits"
import { ToolButton } from "@/components/ui/button"
import * as Menu from "@/components/ui/dropdown-menu"
import { Toggle } from "@/components/ui/toggle"
import { t } from "@/lib/i18n"
import { FolderForm } from "../folder-form"
import { FolderManagerDialog } from "../folder-manager-dialog"
import { FolderPath } from "../folder-path"
import { FolderCreatedContext } from "../navigation-context"
import {
  type AccountFilters,
  type GroupFilter,
  isFiltering,
  MY_VAULT,
  NO_FOLDER,
  scopedFilters,
  validFilter,
} from "./account-filters"

const ALL = "all"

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
    <Menu.Trigger
      className="inline-flex h-7 min-w-0 max-w-44 items-center gap-1.5 rounded-md pr-[7px] pl-1 text-sm font-medium text-muted-foreground outline-none hover:text-brand-ink focus-visible:ring-2 focus-visible:ring-ring aria-expanded:text-brand-ink data-filtered:text-brand-ink"
      aria-label={accessibleLabel}
      title={title}
      data-filtered={active ? "" : undefined}
    >
      {Icon && <Icon className="size-4 shrink-0" />}
      {active &&
      (Icon === Icons.Folder || Icon === Icons.Layers) &&
      label.includes("/") ? (
        <FolderPath label={label} />
      ) : (
        <span
          className={
            !active && Icon === Icons.Folder
              ? "truncate @max-[370px]/items:sr-only"
              : "truncate"
          }
        >
          {label}
        </span>
      )}
      <Icons.ChevronDown className="size-3.5 shrink-0" />
    </Menu.Trigger>
  )
}

export function AccountPicker(props: {
  accounts: readonly VaultView[]
  account?: VaultView
  onSelect: (id?: string) => void
}) {
  const { account } = props
  const all = t("popup.main.filter.accounts")
  const label = account ? vaultLabel(account) : all
  const server = account?.labelLines?.[1]
  const uniqueServer =
    server &&
    !props.accounts.some(
      (vault) => vault.id !== account?.id && vault.labelLines?.[1] === server,
    )
  return (
    <Menu.Root>
      <FilterTrigger
        icon={account ? undefined : Icons.Users}
        label={uniqueServer ? server : label}
        title={label}
        accessibleLabel={t("popup.main.filter.account")}
        active={Boolean(account)}
      />
      <Menu.Content align="end" className="w-auto min-w-48 max-w-80">
        <Menu.RadioGroup
          value={account?.id ?? ALL}
          onValueChange={(value) =>
            props.onSelect(value === ALL ? undefined : value)
          }
        >
          <Menu.RadioItem value={ALL} closeOnClick>
            {all}
          </Menu.RadioItem>
          <Menu.Separator />
          {props.accounts.map((vault) => (
            <Menu.RadioItem key={vault.id} value={vault.id} closeOnClick>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {vault.labelLines?.[1] ?? vaultLabel(vault)}
                {vault.labelLines?.[1] && (
                  <span className="block text-xs text-muted-foreground">
                    {vault.labelLines[0]}
                  </span>
                )}
              </span>
              {vault.status === "locked" && <Icons.Lock className="ml-auto" />}
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
      </Menu.Content>
    </Menu.Root>
  )
}

interface GroupFilters {
  filters: AccountFilters
  /** The accounts as listed whole, before any filter: what the pickers choose from. */
  vaults: readonly VaultView[]
  onChange: (filters: AccountFilters) => void
  onChanged: () => void
}

/** The list's account filters, for the buttons and pickers placed with each account. */
export const GroupFilterContext = createContext<GroupFilters | null>(null)

/** The owner and collection are one choice, so they cannot contradict each other. */
function VaultMenu(props: {
  vault: VaultView
  filter: GroupFilter
  onChoose: (next: GroupFilter) => void
}) {
  const { filter } = props
  const [open, setOpen] = useState(false)
  const groups = props.vault.groups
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
    props.onChoose({
      folder: filter.folder,
      owner: collection?.organizationId ?? (value === ALL ? null : value),
      collection: collection?.id ?? null,
    })
  }
  return (
    <Menu.Root open={open} onOpenChange={setOpen}>
      <FilterTrigger
        icon={selected ? Icons.Layers : Icons.Building2}
        label={name}
        title={selected && owner ? `${owner.name} / ${name}` : name}
        active={Boolean(filter.owner || selected)}
      />
      <Menu.Content align="end" className="w-64 max-w-(--available-width)">
        <Menu.RadioGroup
          value={selected ? `collection:${selected.id}` : (filter.owner ?? ALL)}
          onValueChange={choose}
        >
          <Menu.RadioItem value={ALL} closeOnClick>
            {all}
          </Menu.RadioItem>
          <Menu.RadioItem value={MY_VAULT} closeOnClick>
            {mine}
          </Menu.RadioItem>
          {choices.map((org) => (
            <Fragment key={org.id}>
              <Menu.Separator />
              <Menu.RadioItem value={org.id} closeOnClick>
                <Icons.Building2 />
                <span className="truncate">{org.name}</span>
              </Menu.RadioItem>
              {menuPaths(byOrganization.get(org.id) ?? []).map((collection) => (
                <Menu.RadioItem
                  key={collection.id}
                  value={`collection:${collection.id}`}
                  closeOnClick
                  aria-label={`${org.name}/${collection.name}`}
                  title={`${org.name}/${collection.name}`}
                >
                  <Icons.Layers
                    style={{
                      marginLeft: 12 + Math.min(collection.depth, 6) * 14,
                    }}
                  />
                  <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
                    {collection.displayName}
                  </span>
                </Menu.RadioItem>
              ))}
            </Fragment>
          ))}
        </Menu.RadioGroup>
      </Menu.Content>
    </Menu.Root>
  )
}

/** One compact control reveals the account's folder, owner and collection together. */
export function GroupFilterButton(props: {
  vaultId: string
  compact: boolean
}) {
  const context = useContext(GroupFilterContext)
  const vault = context?.vaults.find(
    (candidate) => candidate.id === props.vaultId,
  )
  if (!context || !vault || !keepsFolders(vault)) return null
  const { filters, onChange } = context
  const shown = filters.shown.includes(props.vaultId)
  if (
    !props.compact &&
    !shown &&
    !vault.groups?.organizations.length &&
    !vault.groups?.collections.length
  )
    return <FolderMenu vaultId={props.vaultId} />
  const toggle = () =>
    onChange(
      shown
        ? scopedFilters(filters.accountId)
        : { ...filters, shown: [props.vaultId] },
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
      <Icons.ListFilter />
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
        <ToolButton
          size="icon-xs"
          className="ml-auto shrink-0 text-muted-foreground"
          actionLabel={t("popup.main.filter.clear")}
          onClick={() => onChange(scopedFilters(filters.accountId))}
        >
          <Icons.X />
        </ToolButton>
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
      <Menu.Root open={open} onOpenChange={setOpen}>
        <FilterTrigger
          icon={Icons.Folder}
          label={label}
          active={Boolean(selected)}
        />
        <Menu.Content align="end" className="w-56 max-w-(--available-width)">
          <Menu.RadioGroup
            value={selected ? filter.folder : ALL}
            onValueChange={choose}
          >
            <Menu.RadioItem value={ALL} closeOnClick>
              {t("popup.main.filter.allFolders")}
            </Menu.RadioItem>
            {open &&
              menuPaths(folders).map((folder) => (
                <Menu.RadioItem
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
                </Menu.RadioItem>
              ))}
            <Menu.RadioItem value={NO_FOLDER} closeOnClick>
              {t("popup.main.filter.noFolder")}
            </Menu.RadioItem>
          </Menu.RadioGroup>
          <Menu.Separator />
          {Menu.action(Icons.FolderPlus, t("popup.folders.create"), () =>
            setCreating(true),
          )}
          {Menu.action(Icons.FolderCog, t("popup.folders.manage"), () =>
            setManage(true),
          )}
        </Menu.Content>
      </Menu.Root>
      {creating && (
        <FolderForm
          vaultId={vaultId}
          folders={folders}
          close={() => setCreating(false)}
          onSaved={onChanged}
        />
      )}
      <FolderManagerDialog
        open={manage}
        onOpenChange={setManage}
        onCreated={(id) => created?.(vaultId, id)}
        vaultId={vaultId}
        folders={folders}
        onChanged={onChanged}
      />
    </>
  )
}
