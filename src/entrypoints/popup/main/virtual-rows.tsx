import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual"
import { FolderMinusIcon } from "lucide-react"
import {
  type RefObject,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { createPortal } from "react-dom"
import type { VaultView } from "@/background/api"
import {
  BrandIcon,
  vaultHeading,
  vaultLabel,
} from "@/components/keyward/brand-icon"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { useTransientValue } from "@/hooks/use-transient-value"
import type {
  ArchivedItem,
  LoginSummary,
  NoteSummary,
  TrashedItem,
} from "@/lib/providers/types"
import type { Settings } from "@/lib/settings"
import type { View } from "../views"
import { FoldToggle } from "./fold-toggle"
import { FolderHeading, type FolderView } from "./folder-view"
import { type ListRow, relatedRow, rowKey } from "./item-list"
import { ArchivedRow, LoginRow, NoteRow, TrashedRow } from "./item-rows"
import { ListMenu } from "./list-menu"
import { LockVaultButton } from "./lock-vault"
import { useDragScroll } from "./use-drag-scroll"
import { useFolderDrag } from "./use-folder-drag"
import { useRowSelection } from "./use-row-selection"

/** Estimated heights in pixels; each row is measured once it is drawn. */
const VAULT_ROW_HEIGHT = 28
const ITEM_ROW_HEIGHT = { standard: 54, compact: 38 }

function rowButton(list: HTMLElement | null, index: number) {
  return list?.querySelector<HTMLButtonElement>(
    `[data-index="${index}"] [data-row]`,
  )
}

/**
 * Rows of logins and notes in the popup's list area. Only the rows near the visible part are drawn,
 * so thousands of rows scroll as smoothly as a few. The rows scroll with the list area, below
 * whatever comes before them there.
 */
export function VirtualRows({
  rows,
  density,
  scrollElement,
  nameFirst = false,
  lockEach = false,
  onToggleVault,
  folderView,
  onNavigate,
  onOpenLogin,
  onOpenNote,
  onOpenTrashed,
  onOpenArchived,
  onChanged,
}: {
  rows: readonly ListRow[]
  density: Settings["density"]
  /** The element that scrolls the rows. */
  scrollElement: RefObject<HTMLDivElement | null>
  /** Shows each login's name above its username, as in a list sorted by name. */
  nameFirst?: boolean
  /** Gives each account's heading a lock, for when more than one vault is unlocked. */
  lockEach?: boolean
  folderView?: FolderView
  /** Folds or unfolds an account's part of the rows, from its heading. */
  onToggleVault?: (vaultId: string) => void
  onNavigate?: (view: View) => void
  onOpenLogin: (vault: VaultView, login: LoginSummary) => void
  onOpenNote: (vault: VaultView, note: NoteSummary) => void
  onOpenTrashed?: (vault: VaultView, item: TrashedItem) => void
  onOpenArchived?: (vault: VaultView, item: ArchivedItem) => void
  /** An item left the trash or an account locked; the list loads again. */
  onChanged?: () => void
}) {
  const [highlight, setHighlight] = useState<ListRow | null>(null)
  const selection = useRowSelection(rows)
  const folders = useFolderDrag(onChanged, folderView, selection.clear)
  const draggedIndex = useMemo(() => {
    if (!folders.sourceKey) return -1
    return rows.findIndex((row) => rowKey(row) === folders.sourceKey)
  }, [rows, folders.sourceKey])
  useDragScroll(scrollElement, draggedIndex >= 0, (element) => {
    if (folders.unfile && element?.closest("[data-unfile]"))
      return folders.hoverAt(folders.unfile)
    const heading = element?.closest('[data-row^="folder:"]')
    const index = heading?.closest<HTMLElement>("[data-index]")?.dataset.index
    const row = rows[Number(index)]
    folders.hoverAt(row?.type === "folder" ? row : null)
  })
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  /** How far the rows start below the top of the scrolled content. */
  const [scrollMargin, setScrollMargin] = useState(0)

  const measure = useCallback(() => {
    const list = listRef.current
    const scroller = scrollElement.current
    if (!list || !scroller) return
    const listTop = list.getBoundingClientRect().top
    const scrollerTop = scroller.getBoundingClientRect().top
    const margin = Math.round(listTop - scrollerTop + scroller.scrollTop)
    setScrollMargin((current) => (current === margin ? current : margin))
  }, [scrollElement])

  // Content before the rows moves them when it renders anew, as a message appears, or when it
  // changes size without rendering, as a group above folds. A change of size anywhere above
  // resizes one of the rows' ancestors.
  useLayoutEffect(measure)
  useLayoutEffect(() => {
    const scroller = scrollElement.current
    let frame = 0
    const observer = new ResizeObserver(() => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        measure()
      })
    })
    let ancestor = listRef.current?.parentElement ?? null
    while (ancestor && ancestor !== scroller) {
      observer.observe(ancestor)
      ancestor = ancestor.parentElement
    }
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [measure, scrollElement])

  // The virtualizer invalidates all measurements when the key function changes. Keep it
  // stable during scrolling, but refresh the estimates when row density changes.
  const measurements = useMemo(
    () => ({
      getItemKey(index: number) {
        const row = rows[index]
        return row ? rowKey(row) : index
      },
      estimateSize(index: number) {
        const type = rows[index]?.type
        if (type === "folder") return 34
        if (type === "vault") return VAULT_ROW_HEIGHT
        return ITEM_ROW_HEIGHT[density]
      },
    }),
    [rows, density],
  )
  const savedOffset = folderView?.initialOffset ?? 0
  const virtualizer = useVirtualizer({
    count: rows.length,
    // A remount after empty results can restore the same scrollTop without
    // a new native scroll event. Render the saved range on the first frame.
    // Discard offsets beyond the estimated list height after a sync.
    initialOffset:
      savedOffset < rows.length * ITEM_ROW_HEIGHT[density] ? savedOffset : 0,
    // Folding a vault can resize both the rows and the shared viewport.
    useAnimationFrameWithResizeObserver: true,
    getScrollElement: () => scrollElement.current,
    ...measurements,
    // Keep the native drag source mounted when scrolling through a long tree.
    rangeExtractor: (range) => {
      const indices = defaultRangeExtractor(range)
      if (draggedIndex >= 0 && !indices.includes(draggedIndex)) {
        if (draggedIndex < range.startIndex) indices.unshift(draggedIndex)
        else indices.push(draggedIndex)
      }
      return indices
    },
    overscan: 10,
    scrollMargin,
  })

  const [recent, showRecent] = useTransientValue<string>(1800)
  useLayoutEffect(() => {
    const target = folderView?.created
    if (!target) return
    const index = rows.findIndex(
      (row) =>
        row.type === "folder" &&
        row.vaultId === target.vaultId &&
        row.folderId === target.id,
    )
    const createdRow = rows[index]
    if (createdRow?.type !== "folder") return
    virtualizer.scrollToIndex(index, { align: "auto" })
    showRecent(createdRow.key)
    folderView.setCreated(undefined)
  }, [folderView, rows, virtualizer, showRecent])
  // A large branch's parent may already be outside the mounted rows.
  const pendingParent = useRef<{
    index: number
    row: ListRow
    from: Element
  } | null>(null)
  useLayoutEffect(() => {
    const pending = pendingParent.current
    if (!pending) return
    const active = document.activeElement
    if (
      rows[pending.index] !== pending.row ||
      (active !== pending.from && active !== document.body)
    ) {
      pendingParent.current = null
      return
    }
    const button = rowButton(listRef.current, pending.index)
    if (!button) return
    pendingParent.current = null
    button.focus()
  })

  return (
    <ListMenu
      rows={rows}
      folders={folders}
      selected={selection.selected}
      open={highlight !== null}
      onToggleFolder={folderView?.toggle}
      onToggleVault={onToggleVault}
      onOpenStored={(row) => {
        if (row.type === "trashed") onOpenTrashed?.(row.vault, row.item)
        else onOpenArchived?.(row.vault, row.item)
      }}
      onHighlight={setHighlight}
      onNavigate={onNavigate}
      onChanged={onChanged}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Delegate tree navigation to the mounted rows. */}
      <div
        ref={listRef}
        onKeyDown={(event) => {
          if (
            event.defaultPrevented ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey
          )
            return
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
          const from = event.target
          if (!(from instanceof HTMLElement) || !from.matches("[data-row]"))
            return
          const index = Number(
            from.closest<HTMLElement>("[data-index]")?.dataset.index,
          )
          const next = relatedRow(rows, index, event.key === "ArrowRight")
          if (next === undefined) return
          const row = rows[next]
          if (!row) return
          event.preventDefault()
          const button = rowButton(listRef.current, next)
          if (button) button.focus()
          else {
            pendingParent.current = { index: next, row, from }
            virtualizer.scrollToIndex(next)
          }
        }}
        className="relative"
        style={{ height: virtualizer.getTotalSize() }}
      >
        {folders.unfile &&
          folders.dropArea &&
          createPortal(
            <button
              type="button"
              tabIndex={-1}
              data-unfile=""
              {...folders.target(folders.unfile)}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-muted text-sm font-medium data-[drop-target]:bg-accent-pressed data-[drop-target]:text-brand-ink"
            >
              <FolderMinusIcon className="size-4" />
              {folders.unfile.name}
            </button>,
            folders.dropArea,
          )}
        {folders.confirmation && <ConfirmDialog {...folders.confirmation} />}
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index]
          if (!row) return null
          const choice =
            (row.type === "login" || row.type === "note") &&
            (row.dragKind ||
              (row.vault.kind === "bitwarden" &&
                !row.branchKey &&
                row.vault.groups))
              ? selection.forRow(row, item.index)
              : undefined
          const drag = choice
            ? {
                ...("dragKind" in row && row.dragKind
                  ? folders.drag(rowKey(row), row.dragKind, choice.items)
                  : {}),
                onClickCapture: choice.select,
                "aria-pressed": choice.checked,
              }
            : undefined
          return (
            <div
              key={item.key}
              data-index={item.index}
              data-selected={
                row === highlight ||
                choice?.checked ||
                (row.type === "folder" && row.key === recent) ||
                undefined
              }
              data-dragging={
                item.index === draggedIndex ||
                (folders.dragCount > 1 && choice?.checked) ||
                undefined
              }
              data-branch={"branchKey" in row ? row.branchKey : undefined}
              ref={virtualizer.measureElement}
              className="absolute top-0 left-0 w-full px-4 pb-0.5 @max-[320px]/items:px-2 data-selected:[&>*]:bg-accent-pressed data-dragging:opacity-45 data-dragging:[&>div]:bg-transparent!"
              style={{
                transform: `translateY(${item.start - scrollMargin}px)`,
                paddingInlineStart:
                  "depth" in row && row.depth
                    ? `min(${16 + Math.min(row.depth, 5) * 16}px, 27%)`
                    : undefined,
              }}
            >
              {row.type === "folder" && folderView && (
                <FolderHeading
                  row={row}
                  drop={folders.target(row)}
                  onToggle={folderView.toggle}
                />
              )}
              {row.type === "vault" && (
                <div className="flex h-7 items-center gap-1.5 rounded-lg pr-1.5">
                  <button
                    type="button"
                    id={`${listId}-vault-${row.vault.id}`}
                    title={vaultLabel(row.vault)}
                    aria-label={vaultLabel(row.vault)}
                    aria-expanded={row.open}
                    onClick={() => onToggleVault?.(row.vault.id)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch rounded-md px-2 text-left text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <BrandIcon kind={row.vault.kind} className="size-3.5" />
                    <span className="min-w-0 truncate">
                      {vaultHeading(row.vault)}
                    </span>
                  </button>
                  <span className="px-1 text-xs text-muted-foreground tabular-nums">
                    {row.count}
                  </span>
                  {lockEach && (
                    <LockVaultButton vault={row.vault} onLocked={onChanged} />
                  )}
                  <FoldToggle
                    open={row.open}
                    htmlFor={`${listId}-vault-${row.vault.id}`}
                  />
                </div>
              )}
              {row.type === "login" && (
                <LoginRow
                  drag={drag}
                  vault={row.vault}
                  login={row.login}
                  density={density}
                  nameFirst={nameFirst}
                  onOpen={() => onOpenLogin(row.vault, row.login)}
                />
              )}
              {row.type === "trashed" && (
                <TrashedRow
                  vault={row.vault}
                  item={row.item}
                  density={density}
                  onOpen={() => onOpenTrashed?.(row.vault, row.item)}
                  onChanged={() => onChanged?.()}
                />
              )}
              {row.type === "archived" && (
                <ArchivedRow
                  vault={row.vault}
                  item={row.item}
                  density={density}
                  onOpen={() => onOpenArchived?.(row.vault, row.item)}
                  onChanged={() => onChanged?.()}
                />
              )}
              {row.type === "note" && (
                <NoteRow
                  drag={drag}
                  vault={row.vault}
                  note={row.note}
                  density={density}
                  onOpen={() => onOpenNote(row.vault, row.note)}
                />
              )}
            </div>
          )
        })}
      </div>
    </ListMenu>
  )
}
