import {
  Building2Icon,
  ChevronRightIcon,
  FolderIcon,
  FolderTreeIcon,
  LayersIcon,
  ListIcon,
} from "lucide-react"
import { useRef, useState } from "react"
import { compareNames } from "@/components/keyward/format"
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
import { t } from "@/lib/i18n"
import type { ItemGrouping, VaultGroups } from "@/lib/providers/types"
import { cn } from "@/lib/utils"
import { type ListPlace, usePlaceState } from "./list-place"
import type { FolderDrop } from "./use-folder-drag"

const VIEW_KEY = "keyward.bitwarden.view"
const EMPTY = new Set<string>()

type Layout = "tree" | "list" | "collections"

export function useFolderView(place: ListPlace) {
  const dropArea = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<Layout>(() => {
    const stored = localStorage.getItem(VIEW_KEY)
    return stored === "collections" || stored === "tree" ? stored : "list"
  })
  const [folded = EMPTY, setFolded] = usePlaceState(place, "foldedFolders")
  // Hovering opens a branch for the drag only. Keep just the path to a valid drop.
  const [preview, setPreview] = useState<ReadonlySet<string> | null>(null)
  return {
    layout,
    dropArea,
    folded: preview ?? folded,
    reveal(key: string) {
      setPreview((current) => {
        const next = new Set(current ?? folded)
        next.delete(key)
        return next
      })
    },
    endDrag(destination?: string) {
      setPreview(null)
      if (!destination) return
      const next = new Set(folded)
      for (const key of folded) {
        if (destination.startsWith(`${key}/`)) next.delete(key)
      }
      if (next.size !== folded.size) setFolded(next)
    },
    setBranches(keys: readonly string[], collapse: boolean) {
      const next = new Set(folded)
      for (const key of keys) {
        if (collapse) next.add(key)
        else next.delete(key)
      }
      setFolded(next)
    },
    choose(next: Layout) {
      setLayout(next)
      localStorage.setItem(VIEW_KEY, next)
    },
    toggle(key: string) {
      const next = new Set(folded)
      if (!next.delete(key)) next.add(key)
      setFolded(next)
    },
  }
}

export type FolderView = ReturnType<typeof useFolderView>
const icons = { list: ListIcon, tree: FolderTreeIcon, collections: LayersIcon }

export function ViewSwitch({
  view,
  setCollapsed,
  folders,
  collections,
}: {
  view: FolderView
  setCollapsed: (collapse: boolean) => void
  folders: boolean
  collections: boolean
}) {
  const labels = {
    list: t("popup.main.listView"),
    tree: t("popup.main.treeView"),
    collections: t("popup.main.collectionsView"),
  }
  if (!collections && view.layout !== "tree") {
    const next = "tree"
    const Icon = icons[next]
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-brand-ink"
        aria-label={labels[next]}
        title={labels[next]}
        onClick={() => view.choose(next)}
      >
        <Icon />
      </Button>
    )
  }
  const active = !folders && view.layout === "tree" ? "list" : view.layout
  const Current = icons[active]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-brand-ink"
          />
        }
        aria-label={t("popup.main.viewMode")}
        title={t("popup.main.viewMode")}
      >
        <Current />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        <DropdownMenuRadioGroup
          value={active}
          onValueChange={(value) => view.choose(value as Layout)}
        >
          {(["list", "tree", "collections"] as const).map((mode) => {
            if (mode === "tree" && !folders) return null
            if (mode === "collections" && !collections) return null
            const Icon = icons[mode]
            return (
              <DropdownMenuRadioItem key={mode} value={mode} closeOnClick>
                <Icon />
                {labels[mode]}
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
        {active !== "list" && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setCollapsed(true)}>
              {t("popup.folders.collapse")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setCollapsed(false)}>
              {t("popup.folders.expand")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export interface FolderRow {
  vaultId: string
  folderId?: string | null
  empty: boolean
  filterId?: string
  collectionId?: string
  organizationId?: string
  hasSubfolders: boolean
  type: "folder"
  key: string
  name: string
  path: string
  depth: number
  icon: "organization" | "collection" | "folder"
  open: boolean
}

interface Branch<T> {
  name: string
  children: Map<string, Branch<T>>
  items: Set<T>
}

function branch<T>(name: string): Branch<T> {
  return { name, children: new Map(), items: new Set() }
}

function child<T>(parent: Branch<T>, key: string, name: string) {
  let node = parent.children.get(key)
  if (!node) {
    node = branch(name)
    parent.children.set(key, node)
  }
  return node
}

function descend<T>(parent: Branch<T>, path: string): Branch<T>
function descend<T>(
  parent: Branch<T>,
  path: string,
  create: boolean,
): Branch<T> | undefined
function descend<T>(parent: Branch<T>, path: string, create = true) {
  let node = parent
  for (const part of path
    .split("/")
    .map((segment) => segment.trim())
    .filter(Boolean)) {
    const next = create ? child(node, part, part) : node.children.get(part)
    if (!next) return undefined
    node = next
  }
  return node
}

/** Personal folders can be empty drop targets. Shared items can appear on several
 * branches, but never in another organization's branch. */
export function folderRows<T extends object>(
  vaultId: string,
  groups: VaultGroups | undefined,
  items: readonly T[],
  groupingOf: (item: T) => ItemGrouping | undefined,
  folded: ReadonlySet<string>,
  collections: boolean,
  allowMoves: boolean,
) {
  const root = branch<T>("")
  const paths = new Map(
    (groups?.folders ?? []).map((folder) => [folder.id, folder.name]),
  )
  const organizations = new Map(
    (groups?.organizations ?? []).map((org) => [org.id, org.name]),
  )
  const shared = new Map(
    (groups?.collections ?? []).map((collection) => [
      collection.id,
      collection,
    ]),
  )
  for (const item of items) {
    const grouping = groupingOf(item)
    if (!collections) {
      const path = paths.get(grouping?.folderId ?? "")
      const node = path ? descend(root, path) : root
      node.items.add(item)
      continue
    }
    const org = grouping?.organizationId
    if (!org) {
      child(root, "", t("popup.main.filter.myVault")).items.add(item)
      continue
    }
    const parent = child(root, org, organizations.get(org) || org)
    let assigned = false
    for (const id of grouping.collectionIds) {
      const collection = shared.get(id)
      if (collection?.organizationId !== org) continue
      descend(parent, collection.name).items.add(item)
      assigned = true
    }
    if (!assigned) parent.items.add(item)
  }

  // A path inferred from a child, or shared by two folder IDs, has no unique destination.
  const destinations = new Map<Branch<T>, string | undefined>()
  const movable = allowMoves && (collections ? shared.size > 0 : paths.size > 0)
  if (collections) {
    for (const collection of shared.values()) {
      const parent = root.children.get(collection.organizationId)
      if (!parent) continue
      const node = descend(parent, collection.name, movable)
      if (!node) continue
      if (node === parent) continue
      destinations.set(node, destinations.has(node) ? undefined : collection.id)
    }
  } else {
    for (const [id, path] of paths) {
      const node = descend(root, path, movable)
      if (!node) continue
      destinations.set(node, destinations.has(node) ? undefined : id)
    }
  }

  const rows: (
    | FolderRow
    | (T & {
        depth: number
        branchKey: string
        dragKind?: "folder" | "collection"
      })
  )[] = []
  function visit(node: Branch<T>, path: string[], key: string, org?: string) {
    const depth = path.length
    for (const [id, next] of [...node.children].sort((a, b) =>
      compareNames(a[1].name, b[1].name),
    )) {
      const nextPath = [...path, next.name]
      const nextKey = `${key}/${JSON.stringify(id)}`
      const open = !folded.has(nextKey)
      const organizationId = collections && depth === 0 ? id : org
      const sharedIcon = depth === 0 ? "organization" : "collection"
      const filterId = destinations.get(next)
      const writable = filterId && !shared.get(filterId)?.readOnly
      rows.push({
        type: "folder",
        filterId,
        vaultId,
        folderId: !collections && movable ? filterId : undefined,
        organizationId,
        collectionId: collections && movable && writable ? filterId : undefined,
        empty: !next.children.size && !next.items.size,
        hasSubfolders: next.children.size > 0,
        key: nextKey,
        name: next.name,
        path: nextPath.join("/"),
        depth,
        open,
        icon: collections ? sharedIcon : "folder",
      })
      if (open) visit(next, nextPath, nextKey, organizationId)
    }
    for (const item of node.items) {
      const canShare =
        collections && org && !groupingOf(item)?.collectionReadOnly
      let dragKind: "folder" | "collection" | undefined
      if (movable && !collections) dragKind = "folder"
      if (movable && canShare) dragKind = "collection"
      rows.push({ ...item, depth, branchKey: key, dragKind })
    }
  }
  visit(root, [], JSON.stringify([vaultId, collections]))
  return rows
}

export function FolderHeading({
  row,
  drop,
  onToggle,
}: {
  row: FolderRow
  drop?: FolderDrop
  onToggle: (key: string) => void
}) {
  const Icon = {
    organization: Building2Icon,
    collection: LayersIcon,
    folder: FolderIcon,
  }[row.icon]
  return (
    <button
      type="button"
      {...drop}
      data-row={`folder:${row.key}`}
      title={row.path}
      aria-label={row.path}
      aria-expanded={row.empty ? undefined : row.open}
      className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm font-medium outline-none hover:bg-accent data-[drop-target]:bg-accent-pressed data-[drop-target]:text-brand-ink data-[drop-target]:hover:bg-accent-pressed data-[drop-target]:[&_svg]:text-brand-ink focus-visible:bg-accent-pressed focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-ink/25"
      onClick={() => !row.empty && onToggle(row.key)}
      onKeyDown={(event) => {
        if (
          row.empty ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        )
          return
        if (event.key !== (row.open ? "ArrowLeft" : "ArrowRight")) return
        event.preventDefault()
        onToggle(row.key)
      }}
    >
      <ChevronRightIcon
        className={cn(
          "size-3.5 shrink-0 text-muted-foreground",
          row.open && "rotate-90",
          row.empty && "invisible",
        )}
      />
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate">{row.name}</span>
    </button>
  )
}
