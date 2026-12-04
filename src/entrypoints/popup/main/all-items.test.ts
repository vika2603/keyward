import { describe, expect, it } from "vitest"
import type { VaultView } from "@/background/api"
import { offeredFilters, rowsOf } from "./all-items"

function vault(id: string, items: Partial<VaultView> = {}): VaultView {
  return {
    id,
    kind: "bitwarden",
    label: `${id}@example.com`,
    status: "ready",
    logins: [],
    ...items,
  }
}

const WORK = vault("work", {
  logins: [
    { id: "l1", username: "carol", title: "Zebra", favorite: true },
    { id: "l2", username: "alice", title: "" },
  ],
  notes: [{ id: "n1", name: "Door code", favorite: true }],
  trashed: [
    { id: "t1", kind: "login", name: "Old", deletedAt: 1, editable: true },
    { id: "t2", kind: "note", name: "Newer", deletedAt: 5, editable: true },
  ],
  archived: [
    { id: "a1", kind: "login", name: "First", archivedAt: 2, editable: true },
    { id: "a2", kind: "login", name: "Last", archivedAt: 9, editable: true },
  ],
})
const HOME = vault("home", {
  logins: [{ id: "h1", username: "bob", title: "Bank" }],
})

/** Each row as text: a vault heading, a filter bar, or an item's name. */
function described(rows: ReturnType<typeof rowsOf>["rows"]): string[] {
  return rows.map((row) => {
    if (row.type === "vault") return `[${row.vault.id} ${row.count}]`
    if (row.type === "groupFilter") return `(filters ${row.vault.id})`
    return row.name
  })
}

describe("rowsOf", () => {
  it("lists one vault's items of a kind: favorites and others by name, the trash and the archive newest first", () => {
    const rowsOfKind = (kind: Parameters<typeof rowsOf>[1]) =>
      described(rowsOf([WORK], kind, new Set(), []).rows)

    expect(rowsOfKind("all")).toEqual(["alice", "Door code", "Zebra"])
    expect(rowsOfKind("favorites")).toEqual(["Door code", "Zebra"])
    expect(rowsOfKind("logins")).toEqual(["alice", "Zebra"])
    expect(rowsOfKind("notes")).toEqual(["Door code"])
    expect(rowsOfKind("trash")).toEqual(["Newer", "Old"])
    expect(rowsOfKind("archive")).toEqual(["Last", "First"])
  })

  it("heads each of several vaults, folds one to its heading, and leaves out one with nothing of a narrower kind", () => {
    expect(
      described(rowsOf([WORK, HOME], "all", new Set(["home"]), ["work"]).rows),
    ).toEqual([
      "[work 3]",
      "(filters work)",
      "alice",
      "Door code",
      "Zebra",
      "[home 1]",
    ])

    const notes = rowsOf([WORK, HOME], "notes", new Set(), [])
    expect(described(notes.rows)).toEqual(["[work 1]", "Door code"])
    expect(notes.itemCount).toBe(1)

    expect(
      described(rowsOf([WORK, HOME], "notes", new Set(), ["home"]).rows),
    ).toEqual(["[work 1]", "Door code", "[home 0]", "(filters home)"])
  })
})

describe("offeredFilters", () => {
  it("offers each kind only when a vault has it, and the site's items when asked", () => {
    expect(offeredFilters([HOME], false)).toEqual(["all"])
    expect(offeredFilters([HOME, WORK], true)).toEqual([
      "site",
      "all",
      "favorites",
      "logins",
      "notes",
      "archive",
      "trash",
    ])
  })
})
