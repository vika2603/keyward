import {
  type DragEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react"
import { type BackgroundApi, callBackground } from "@/background/api"
import {
  notify,
  notifyError,
  notifyWithUndo,
} from "@/components/keyward/notify"
import { t } from "@/lib/i18n"
import type { FolderRow } from "./folder-rows"
import type { FolderView } from "./folder-view"
import type { Entry } from "./use-row-selection"

type Move = BackgroundApi["popup.moveToFolder"]["payload"]
type Add = BackgroundApi["popup.addToCollection"]["payload"]
type Source = {
  kind: "collection" | "folder"
  items: Entry[]
  dropArea?: HTMLElement | null
  token: string
  key: string
}
type Pending = {
  requests: Add[]
  key?: string
  path: string
  item: string
  open: boolean
  remove: boolean
}
const marker = "application/x-keyward-item"

/** Snapshot only the icon and label, independent of row width and hover state. */
function setItemPreview(event: DragEvent, count: number) {
  const button = event.currentTarget
  const preview = document.createElement("div")
  preview.inert = true
  preview.className =
    "pointer-events-none fixed top-0 right-full flex w-max max-w-56 items-center gap-2.5 overflow-hidden rounded-xl bg-accent px-3 py-2 text-foreground"
  for (const child of button.children) preview.append(child.cloneNode(true))
  if (count > 1) {
    const badge = document.createElement("span")
    badge.className =
      "rounded-full bg-accent-pressed text-accent-foreground shrink-0 px-2 py-0.5 text-xs font-medium"
    badge.textContent = String(count)
    preview.append(badge)
  }
  document.body.append(preview)

  const bounds = button.getBoundingClientRect()
  const x = (event.clientX - bounds.left) / bounds.width
  const y = (event.clientY - bounds.top) / bounds.height
  event.dataTransfer.setDragImage(
    preview,
    Math.round(x * preview.offsetWidth),
    Math.round(y * preview.offsetHeight),
  )
  // The browser captures the image after dragstart returns.
  requestAnimationFrame(() => preview.remove())
}

export function useFolderDrag(
  onChanged: () => void,
  folderView: FolderView | undefined,
  clearSelection: () => void,
) {
  const [source, setSource] = useState<Source | null>(null)
  const busy = useRef(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [over, setOver] = useState<FolderRow | null>(null)

  // Pause over a folded parent to reach a deeper destination in one drag.
  const expand = useEffectEvent((key: string) => folderView?.reveal(key))
  useEffect(() => {
    if (!over?.hasSubfolders || over.open) return
    const timer = window.setTimeout(() => expand(over.key), 600)
    return () => window.clearTimeout(timer)
  }, [over])

  // Stop at the first failure. Only undo writes the server actually acknowledged.
  async function batch<T>(
    requests: T[],
    write: (request: T) => Promise<unknown>,
  ) {
    if (busy.current || !requests.length) return []
    busy.current = true
    const done: T[] = []
    try {
      for (const request of requests) {
        await write(request)
        done.push(request)
      }
    } catch (error) {
      notifyError(error)
      if (requests.length > 1)
        notify(
          t("popup.folders.partial", {
            done: done.length,
            total: requests.length,
          }),
          "error",
        )
    } finally {
      busy.current = false
      if (done.length) {
        clearSelection()
        onChanged()
      }
    }
    return done
  }

  async function setFavorites(items: Entry[], favorite: boolean) {
    const requests = items
      .filter((item) => item.favorite !== favorite)
      .map(({ vaultId, itemId }) => ({ vaultId, itemId, favorite }))
    const write = (request: BackgroundApi["popup.setFavorite"]["payload"]) =>
      callBackground("popup.setFavorite", request)
    const done = await batch(requests, write)
    if (!done.length) return
    notifyWithUndo(
      t(favorite ? "popup.folders.favorited" : "popup.folders.unfavorited", {
        count: done.length,
      }),
      () => {
        void batch(
          done.map((request) => ({ ...request, favorite: !favorite })),
          write,
        )
      },
    )
  }

  async function move(items: Entry[], folderId: string | null, folder: string) {
    const requests = items
      .map(({ vaultId, itemId, grouping }) => ({
        vaultId,
        itemId,
        folderId,
        fromFolderId: grouping?.folderId ?? null,
      }))
      .filter((request) => request.fromFolderId !== folderId)
    const write = (request: Move) =>
      callBackground("popup.moveToFolder", request)
    const done = await batch(requests, write)
    if (!done.length) return
    const message =
      done.length === 1
        ? t("popup.folders.moved", { folder })
        : t("popup.folders.movedCount", { folder, count: done.length })
    notifyWithUndo(message, () => {
      void batch(
        done.map((request) => ({
          ...request,
          folderId: request.fromFolderId,
          fromFolderId: request.folderId,
        })),
        write,
      )
    })
  }

  function askCollection(
    items: Entry[],
    collectionId: string,
    path: string,
    remove = false,
    key?: string,
  ) {
    const changed = items.filter(
      (entry) =>
        entry.grouping?.collectionIds.includes(collectionId) === remove,
    )
    if (!changed.length) return
    setPending({
      requests: changed.map(({ vaultId, itemId }) => ({
        vaultId,
        itemId,
        collectionId,
      })),
      key,
      path,
      remove,
      item: changed[0]?.name ?? "",
      open: true,
    })
  }

  async function confirm({ requests, remove, key, path }: Pending) {
    const done = await batch(requests, (request) =>
      callBackground(
        remove ? "popup.removeFromCollection" : "popup.addToCollection",
        request,
      ),
    )
    if (done.length) folderView?.endDrag(key)
    if (done.length === requests.length)
      notify(
        t(remove ? "popup.collections.removed" : "popup.collections.added", {
          path,
        }),
        "success",
      )
    setPending(null)
  }

  function reset() {
    setSource(null)
    setOver(null)
  }

  function drag(key: string, kind: Source["kind"], items: Entry[]) {
    return {
      draggable: true,
      onDragStart(event: DragEvent) {
        if (busy.current || !items.length) return event.preventDefault()
        const token = crypto.randomUUID()
        setSource({
          items,
          kind,
          key,
          token,
          dropArea: folderView?.dropArea.current,
        })
        if (items.length === 1) clearSelection()
        event.dataTransfer.clearData()
        event.dataTransfer.setData(marker, token)
        event.dataTransfer.effectAllowed =
          kind === "collection" ? "copy" : "move"
        setItemPreview(event, items.length)
      },
      onDragEnd() {
        folderView?.endDrag()
        reset()
      },
    }
  }

  const unfile: FolderRow | undefined =
    source?.kind === "folder" &&
    source.items.some((item) => item.grouping?.folderId)
      ? {
          type: "folder",
          key: "unfile",
          icon: "folder",
          depth: 0,
          empty: true,
          open: false,
          hasSubfolders: false,
          vaultId: source.items[0]?.vaultId ?? "",
          folderId: null,
          name: t("popup.main.filter.noFolder"),
          path: t("popup.main.filter.noFolder"),
        }
      : undefined

  function canHover(row: FolderRow) {
    return (
      source &&
      source.kind === row.icon &&
      source.items.every(
        (item) =>
          item.vaultId === row.vaultId &&
          (row.icon === "folder" ||
            (row.organizationId &&
              item.grouping?.organizationId === row.organizationId &&
              !item.grouping.collectionReadOnly)),
      )
    )
  }
  function hoverAt(row: FolderRow | null) {
    setOver(row && canHover(row) ? row : null)
  }

  function target(row: FolderRow) {
    if (!source || !canHover(row)) return
    const { key, folderId, collectionId } = row
    const { items } = source
    const valid = collectionId
      ? items.some(
          (item) => !item.grouping?.collectionIds.includes(collectionId),
        )
      : folderId !== undefined &&
        items.some((item) => (item.grouping?.folderId ?? null) !== folderId)
    function hover(event: DragEvent) {
      if (!valid || !event.dataTransfer.types.includes(marker)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = collectionId ? "copy" : "move"
    }
    return {
      "data-drop-target": (valid && over?.key === key) || undefined,
      onDragEnter: hover,
      onDragOver: hover,
      onDrop(event: DragEvent) {
        if (!valid || event.dataTransfer.getData(marker) !== source.token)
          return
        event.preventDefault()
        reset()
        if (
          !event.currentTarget.contains(
            document.elementFromPoint(event.clientX, event.clientY),
          )
        )
          return
        if (collectionId)
          askCollection(items, collectionId, row.path, false, key)
        else if (folderId !== undefined) {
          folderView?.endDrag(row.key)
          void move(items, folderId, row.path)
        }
      },
    }
  }

  function prompt(data: Pending) {
    const { remove, item, path, requests } = data
    const many = requests.length > 1
    let title = t(
      remove ? "popup.collections.removeTitle" : "popup.collections.addTitle",
      { item, path },
    )
    let description = t(
      remove
        ? "popup.collections.removeDescription"
        : "popup.collections.addDescription",
    )
    if (many) {
      title = t("popup.collections.addMany", { count: requests.length, path })
      description = t("popup.collections.shareMany")
    }
    return {
      open: data.open,
      title,
      description,
      confirmLabel: t(
        remove ? "popup.collections.remove" : "popup.collections.add",
      ),
      confirmVariant: remove ? ("destructive" as const) : ("default" as const),
      onClose: () => setPending({ ...data, open: false }),
      onConfirm: () => void confirm(data),
    }
  }
  return {
    drag,
    target,
    hoverAt,
    unfile,
    move,
    setFavorites,
    askCollection,
    confirmation: pending && prompt(pending),
    dropArea: source?.dropArea,
    dragCount: source?.items.length ?? 0,
    sourceKey: source?.key,
  }
}

export type ItemDrag = Partial<
  ReturnType<ReturnType<typeof useFolderDrag>["drag"]>
>
export type FolderDrop = ReturnType<ReturnType<typeof useFolderDrag>["target"]>
