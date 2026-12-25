import {
  Building2Icon,
  ChevronRightIcon,
  EllipsisIcon,
  FolderIcon,
  FolderPlusIcon,
  FolderTreeIcon,
  LayersIcon,
} from "lucide-react"
import {
  createContext,
  useContext,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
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
import { cn } from "@/lib/utils"
import { branchOpen, type FolderRow } from "./folder-rows"
import { type ListPlace, usePlaceState } from "./list-place"
import type { FolderDrop } from "./use-folder-drag"

const COLLECTIONS_KEY = "keyward.groupByCollection"
const EXPANDED_KEY = "keyward.expandedFolderIds"
function expandedFolders(): ReadonlySet<string> {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(EXPANDED_KEY) ?? "[]",
    )
    if (Array.isArray(value))
      return new Set(
        value.filter((key) => typeof key === "string" && key.startsWith("f:")),
      )
  } catch {
    /* A damaged preference should not block browsing. */
  }
  return new Set()
}
export function useFolderView(place: ListPlace, showAll: () => void) {
  const dropArea = useRef<HTMLDivElement>(null)
  const [byCollection, groupByCollection] = useState(
    () => localStorage.getItem(COLLECTIONS_KEY) === "true",
  )
  function setByCollection(enabled: boolean) {
    groupByCollection(enabled)
    if (enabled) localStorage.setItem(COLLECTIONS_KEY, "true")
    else localStorage.removeItem(COLLECTIONS_KEY)
  }
  const [saved, setSaved] = usePlaceState(place, "branchOverrides")
  const [initial] = useState(expandedFolders)
  const overrides = saved ?? initial
  const [created, setCreated] = usePlaceState(place, "createdFolder")
  // The item editor may have created a folder while the library was unmounted.
  const revealCreated = useEffectEvent(() => {
    showAll()
    setByCollection(false)
  })
  useLayoutEffect(() => {
    if (created) revealCreated()
  }, [created])
  const [preview, setPreview] = useState<ReadonlySet<string> | null>(null)
  function save(next: Set<string>) {
    setSaved(next)
    localStorage.setItem(
      EXPANDED_KEY,
      JSON.stringify([...next].filter((key) => key.startsWith("f:"))),
    )
  }
  function setBranches(keys: readonly string[], collapse: boolean) {
    const next = new Set(overrides)
    for (const key of keys) {
      if (key.startsWith("f:") !== collapse) next.add(key)
      else next.delete(key)
    }
    save(next)
  }
  return {
    dropArea,
    initialOffset: place.scrollTop,
    byCollection,
    setByCollection,
    created,
    setCreated,
    setBranches,
    onCreated(vaultId: string, id: string) {
      setCreated({ vaultId, id })
    },
    overrides: preview ?? overrides,
    reveal(key: string) {
      setPreview((current) => {
        const next = new Set(current ?? overrides)
        if (key.startsWith("f:")) next.add(key)
        else next.delete(key)
        return next
      })
    },
    endDrag(destination?: string) {
      setPreview(null)
      if (!destination) return
      // Open the target and its ancestors, including a branch previewed during a drag.
      const keys = [destination]
      if (destination.startsWith("f:")) {
        for (const key of preview ?? [])
          if (destination.startsWith(`${key}/`)) keys.push(key)
      } else {
        for (const key of overrides)
          if (destination.startsWith(`${key}/`)) keys.push(key)
      }
      setBranches(keys, false)
    },
    toggle(key: string) {
      setBranches([key], branchOpen(key, overrides))
    },
  }
}
export type FolderView = ReturnType<typeof useFolderView>

export function FolderActions({
  view,
  setCollapsed,
  collections,
  canFold,
}: {
  view: FolderView
  setCollapsed: (collapse: boolean) => void
  canFold: boolean
  collections: boolean
}) {
  const Current = collections && view.byCollection ? LayersIcon : EllipsisIcon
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
        aria-label={t("popup.main.folderActions")}
        title={t("popup.main.folderActions")}
      >
        <Current />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        {collections && (
          <>
            <DropdownMenuRadioGroup
              value={view.byCollection ? "collections" : "folders"}
              onValueChange={(value) =>
                view.setByCollection(value === "collections")
              }
            >
              <DropdownMenuRadioItem value="folders" closeOnClick>
                <FolderTreeIcon />
                {t("popup.main.byFolder")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="collections" closeOnClick>
                <LayersIcon />
                {t("popup.main.collectionsView")}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            {canFold && <DropdownMenuSeparator />}
          </>
        )}
        {canFold && (
          <>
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

export const NewSubfolderContext = createContext<
  ((row: FolderRow) => void) | null
>(null)

export function FolderHeading({
  row,
  drop,
  onToggle,
}: {
  row: FolderRow
  drop?: FolderDrop
  onToggle: (key: string) => void
}) {
  const create = useContext(NewSubfolderContext)
  const Icon = {
    organization: Building2Icon,
    collection: LayersIcon,
    folder: FolderIcon,
  }[row.icon]
  return (
    <div className="group/branch relative rounded-lg hover:bg-accent">
      <button
        type="button"
        {...drop}
        data-row={`folder:${row.key}`}
        title={row.path}
        aria-label={row.path}
        aria-expanded={row.empty ? undefined : row.open}
        className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-sm font-medium outline-none hover:bg-accent data-[drop-target]:bg-accent-pressed data-[drop-target]:text-brand-ink data-[drop-target]:hover:bg-accent-pressed data-[drop-target]:[&_svg]:text-brand-ink focus-visible:bg-accent-pressed focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-ink/25"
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
        {row.count !== undefined && (
          <span
            aria-hidden="true"
            className={cn(
              "ml-auto text-xs font-normal text-muted-foreground tabular-nums",
              row.canCreate &&
                "group-hover/branch:invisible group-focus-within/branch:invisible",
            )}
          >
            {row.count}
          </span>
        )}
      </button>
      {row.canCreate && create && (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          className="pointer-events-none absolute top-1 right-1 text-muted-foreground opacity-0 hover:text-brand-ink group-hover/branch:pointer-events-auto group-hover/branch:opacity-100 group-focus-within/branch:pointer-events-auto group-focus-within/branch:opacity-100"
          aria-label={t("popup.folders.sub")}
          title={t("popup.folders.sub")}
          onClick={() => create(row)}
        >
          <FolderPlusIcon />
        </Button>
      )}
    </div>
  )
}
