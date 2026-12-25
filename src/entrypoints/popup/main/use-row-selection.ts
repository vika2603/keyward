import { type MouseEvent, useEffect, useMemo, useState } from "react"
import type { ItemGrouping } from "@/lib/providers/types"
import { hasOpenPopupLayer } from "../open-layer"
import type { ListRow } from "./item-list"

export type EntryRow = Extract<ListRow, { type: "login" | "note" }>
export type Entry = {
  vaultId: string
  itemId: string
  name: string
  favorite: boolean
  grouping?: ItemGrouping
}

export function entryOf(row: EntryRow): Entry {
  const item = row.type === "login" ? row.login : row.note
  return {
    vaultId: row.vault.id,
    itemId: item.id,
    name: row.name,
    favorite: Boolean(item.favorite),
    grouping: item.grouping,
  }
}

export function useRowSelection(rows: readonly ListRow[]) {
  const [selection, setSelection] = useState<{
    rows: readonly ListRow[]
    anchor: number
    ids: Set<string>
    vaultId: string
  } | null>(null)
  // Never act on hidden selections after a tab, filter, or layout change.
  const current = selection?.rows === rows ? selection : null
  if (selection && !current) setSelection(null)
  const selected = useMemo(() => {
    const result = new Map<string, Entry>()
    if (current)
      for (const row of rows) {
        if (
          (row.type !== "login" && row.type !== "note") ||
          row.vault.id !== current.vaultId
        )
          continue
        const id = row.type === "login" ? row.login.id : row.note.id
        if (current.ids.has(id)) result.set(id, entryOf(row))
      }
    return [...result.values()]
  }, [rows, current])

  useEffect(() => {
    if (!current) return
    const clear = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !hasOpenPopupLayer()
      ) {
        event.preventDefault()
        setSelection(null)
      }
    }
    document.addEventListener("keydown", clear)
    return () => document.removeEventListener("keydown", clear)
  }, [current])

  function forRow(row: EntryRow, index: number) {
    const entry = entryOf(row)
    const prior = current?.vaultId === entry.vaultId ? current : null
    const checked = !!prior?.ids.has(entry.itemId)
    const items = checked ? selected : [entry]
    function select(event: MouseEvent) {
      if (!event.metaKey && !event.ctrlKey && !event.shiftKey) {
        setSelection(null)
        return
      }
      event.preventDefault()
      event.stopPropagation()
      const range = event.shiftKey && prior
      const ids = new Set(
        range && !event.metaKey && !event.ctrlKey ? [] : prior?.ids,
      )
      if (range) {
        const from = Math.min(prior.anchor, index)
        const to = Math.max(prior.anchor, index)
        for (const candidate of rows.slice(from, to + 1)) {
          if (
            (candidate.type !== "login" && candidate.type !== "note") ||
            candidate.vault.id !== entry.vaultId ||
            candidate.dragKind !== row.dragKind
          )
            continue
          ids.add(entryOf(candidate).itemId)
        }
      } else if (!ids.delete(entry.itemId)) ids.add(entry.itemId)
      setSelection(
        ids.size
          ? {
              rows,
              anchor: range ? prior.anchor : index,
              ids,
              vaultId: entry.vaultId,
            }
          : null,
      )
    }
    return { checked, items, select }
  }

  return { selected, forRow, clear: () => setSelection(null) }
}
