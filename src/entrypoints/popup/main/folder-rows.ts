import { compareNames } from "@/components/keyward/format"
import { t } from "@/lib/i18n"
import type { ItemGrouping, VaultGroups } from "@/lib/providers/types"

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
  items: readonly T[],
  {
    vaultId,
    groups,
    groupingOf,
    folded,
    collections,
    allowMoves,
  }: {
    vaultId: string
    groups: VaultGroups | undefined
    groupingOf: (item: T) => ItemGrouping | undefined
    folded: ReadonlySet<string>
    collections: boolean
    allowMoves: boolean
  },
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
