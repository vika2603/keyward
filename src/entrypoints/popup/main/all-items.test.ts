import { describe, expect, it } from "vitest"
import type { VaultView } from "@/background/api"
import { bitwardenAccount } from "@/lib/providers/test-support"
import { MY_VAULT, narrowed, validFilter } from "./account-filters"
import {
  type ItemKind,
  itemView,
  offeredFilters,
  rowsOf,
  rowsOfVault,
  shownFilter,
} from "./item-list"

function vault(id: string, items: Partial<VaultView> = {}): VaultView {
  return {
    ...bitwardenAccount(id, `${id}@example.com`),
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
    {
      id: "a2",
      kind: "login",
      name: "Last",
      host: "example.com",
      archivedAt: 9,
      editable: false,
    },
  ],
})
const HOME = vault("home", {
  logins: [{ id: "h1", username: "bob", title: "Bank" }],
})

/** Each row as text: a vault heading, a filter bar, or an item's name. */
function described(rows: ReturnType<typeof rowsOf>["rows"]): string[] {
  return rows.map((row) => {
    if (row.type === "vault") return `[${row.vault.id} ${row.count}]`
    return row.name
  })
}

describe("rowsOf", () => {
  it("counts a folded vault without reading each title to build and sort invisible rows", () => {
    const folded = vault("folded", {
      logins: [
        {
          id: "login",
          username: "alice",
          get title(): string {
            throw new Error("Read hidden row")
          },
        },
      ],
    })
    const result = rowsOf([folded, HOME], {
      kind: "all",
      foldedVaults: new Set(["folded"]),
    })
    expect(result.itemCount).toBe(2)
    expect(described(result.rows)).toEqual(["[folded 1]", "[home 1]", "Bank"])
  })

  it("offers empty folders but never guesses an implicit or ambiguous drop target", () => {
    const groups = {
      folders: [
        { id: "first", name: "Shared" },
        { id: "second", name: "Shared" },
        { id: "empty", name: "Work/Infra" },
      ],
      organizations: [],
      collections: [],
    }
    const items = [{ ...WORK, groups }]
    const tree = rowsOf(items, { kind: "all", branchOverrides: "all" })
    expect(
      tree.rows
        .filter((row) => row.type === "folder")
        .map((row) => [row.path, row.folderId]),
    ).toEqual([
      ["Shared", undefined],
      ["Work", undefined],
      ["Work/Infra", "empty"],
    ])
    expect(tree.itemCount).toBe(3)
    for (const kind of ["archive", "trash"] as const) {
      expect(
        rowsOf(items, { kind, branchOverrides: "all" }).rows.some(
          (row) => row.type === "folder",
        ),
      ).toBe(false)
    }
  })

  it("keeps implicit parents, orphaned logins and like-named folders in separate accounts", () => {
    const folders = [{ id: "infra", name: "Work/Infra" }]
    const groups = { folders, organizations: [], collections: [] }
    const grouping = {
      folderId: "infra",
      organizationId: null,
      collectionIds: [],
    }
    const make = (id: string) =>
      vault(id, {
        groups,
        logins: [
          { id: "1", title: "Portal", username: "a", grouping },
          {
            id: "2",
            title: "Old",
            username: "b",
            grouping: { ...grouping, folderId: "removed" },
          },
        ],
      })
    const items = [make("a"), make("b")]
    const tree = (branchOverrides: ReadonlySet<string> | "all") =>
      rowsOf(items, { kind: "all", branchOverrides })
    const initial = tree(new Set())
    expect(described(initial.rows)).toEqual([
      "[a 2]",
      "Work",
      "Old",
      "[b 2]",
      "Work",
      "Old",
    ])
    const branches = tree("all").rows.filter((row) => row.type === "folder")
    const first = branches[0]
    if (!first) throw new Error("Missing parent")
    expect(first.name).toBe("Work")
    expect(first.key).not.toContain("Work")
    const result = tree(new Set(branches.slice(1).map((row) => row.key)))
    expect(described(result.rows)).toEqual([
      "[a 2]",
      "Work",
      "Old",
      "[b 2]",
      "Work",
      "Infra",
      "Portal",
      "Old",
    ])
    expect(result.itemCount).toBe(4)
  })

  it("only offers writable, unambiguous collection paths for organization items", () => {
    const groups = {
      folders: [],
      organizations: [{ id: "a", name: "Team" }],
      collections: ["Parent/Empty", "Locked", "Duplicate", "Duplicate"].map(
        (name, index) => ({
          name,
          id: String(index),
          organizationId: "a",
          readOnly: name === "Locked",
        }),
      ),
    }
    const grouping = { organizationId: "a", folderId: null, collectionIds: [] }
    const bw = vault("bw", {
      groups,
      notes: [
        { id: "shared", name: "Shared", grouping },
        {
          id: "locked",
          name: "Locked item",
          grouping: { ...grouping, collectionReadOnly: true },
        },
        { id: "mine", name: "Personal" },
      ],
    })
    const { rows } = rowsOf([bw], {
      kind: "all",
      branchOverrides: "all",
      byCollection: true,
    })
    expect(
      rows.filter((row) => row.type === "folder" && row.collectionId),
    ).toMatchObject([
      { path: "Team/Parent/Empty", organizationId: "a", collectionId: "0" },
    ])
    expect(
      rows.find((row) => row.type === "folder" && row.path === "Team/Locked"),
    ).toMatchObject({ filterId: "1", collectionId: undefined })
    expect(
      rows.find(
        (row) => row.type === "folder" && row.path === "Team/Duplicate",
      ),
    ).toMatchObject({ filterId: undefined, collectionId: undefined })
    expect(
      rows.filter((row) => row.type === "note" && row.dragKind),
    ).toMatchObject([{ name: "Shared", dragKind: "collection" }])
  })

  it("nests collections within their organization, keeping multiple memberships and a unique count", () => {
    const groups = {
      folders: [],
      organizations: [
        { id: "a", name: "A" },
        { id: "b", name: "B" },
      ],
      collections: [
        { id: "one", organizationId: "a", name: "Work/Infra" },
        { id: "two", organizationId: "a", name: "Work/Design" },
        { id: "three", organizationId: "b", name: "Work/Infra" },
      ],
    }
    const grouping = {
      organizationId: "a",
      folderId: null,
      collectionIds: ["one", "two", "one", "three"],
    }
    const shared = vault("bw", {
      groups,
      logins: [{ id: "1", title: "Portal", username: "alex", grouping }],
      notes: [
        {
          id: "n",
          name: "Note",
          grouping: {
            ...grouping,
            organizationId: "b",
            collectionIds: ["three"],
          },
        },
      ],
    })
    const tree = (folded: string[]) =>
      rowsOf([shared], {
        kind: "all",
        branchOverrides: new Set(folded),
        byCollection: true,
      })
    const result = tree([])
    expect(result.itemCount).toBe(2)
    expect(described(result.rows)).toEqual([
      "A",
      "Work",
      "Design",
      "Portal",
      "Infra",
      "Portal",
      "B",
      "Work",
      "Infra",
      "Note",
    ])
    const parent = result.rows.find(
      (row) => row.type === "folder" && row.path === "A/Work",
    )
    if (parent?.type !== "folder") throw new Error("Missing parent")
    expect(described(tree([parent.key]).rows)).toEqual([
      "A",
      "Work",
      "B",
      "Work",
      "Infra",
      "Note",
    ])
    const links = result.rows.filter((row) => row.type === "login")
    expect(links[0]?.branchKey).not.toBe(links[1]?.branchKey)
  })

  it("lists one vault's items of a kind: favorites and others by name, the trash and the archive newest first", () => {
    const rowsOfKind = (kind: ItemKind) =>
      described(rowsOf([WORK], { kind }).rows)

    expect(rowsOfKind("all")).toEqual(["alice", "Door code", "Zebra"])
    expect(rowsOfKind("favorites")).toEqual(["Door code", "Zebra"])
    expect(rowsOfKind("logins")).toEqual(["alice", "Zebra"])
    expect(rowsOfKind("notes")).toEqual(["Door code"])
    expect(rowsOfKind("trash")).toEqual(["Newer", "Old"])
    expect(rowsOfKind("archive")).toEqual(["Last", "First"])
  })

  it("heads each of several vaults, folds one to its heading, and leaves out one with nothing of a narrower kind", () => {
    expect(
      described(
        rowsOf([WORK, HOME], { kind: "all", foldedVaults: new Set(["home"]) })
          .rows,
      ),
    ).toEqual(["[work 3]", "alice", "Door code", "Zebra", "[home 1]"])

    const notes = rowsOf([WORK, HOME], { kind: "notes" })
    expect(described(notes.rows)).toEqual(["[work 1]", "Door code"])
    expect(notes.itemCount).toBe(1)
  })
})

it("opens stored rows with the correct detail, permissions and timestamp", () => {
  const firstView = (kind: "archive" | "trash") => {
    const [row] = rowsOf([WORK], { kind }).rows
    if (row?.type !== "archived" && row?.type !== "trashed")
      throw new Error("Missing stored item")
    return itemView(row)
  }
  expect(firstView("trash")).toEqual({
    name: "note",
    vault: WORK,
    note: { id: "t2", name: "Newer" },
    trashed: { editable: true, deletedAt: 5 },
  })
  expect(firstView("archive")).toEqual({
    name: "detail",
    vault: WORK,
    login: { id: "a2", title: "Last", host: "example.com", username: "" },
    archived: { editable: false, archivedAt: 9 },
  })
})

it("keeps the background order for a single vault's site matches", () => {
  expect(described(rowsOfVault(WORK))).toEqual(["Zebra", "alice", "Door code"])
})

it("keeps available filters and falls back when a kind disappears", () => {
  const offered = offeredFilters([HOME], true)
  expect(shownFilter("all", offered, true)).toBe("all")
  expect(shownFilter("notes", offered, true)).toBe("site")
  expect(shownFilter("notes", offered, false)).toBe("all")
})

describe("offeredFilters", () => {
  it("keeps structured items separate from secure notes and login suggestions", () => {
    const kinds = ["card", "identity", "sshKey"] as const
    const accounts = [
      vault("work", {
        logins: HOME.logins,
        notes: [
          { id: "memo", name: "Memo" },
          ...kinds.map((recordKind) => ({
            recordKind,
            name: recordKind,
            id: recordKind,
          })),
        ],
      }),
    ]
    expect(offeredFilters(accounts, false)).toEqual([
      "all",
      "logins",
      "notes",
      ...kinds,
    ])
    expect(described(rowsOf(accounts, { kind: "notes" }).rows)).toEqual([
      "Memo",
    ])
    expect(described(rowsOf(accounts, { kind: "logins" }).rows)).toEqual([
      "Bank",
    ])
    for (const kind of kinds)
      expect(described(rowsOf(accounts, { kind }).rows)).toEqual([kind])
  })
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

describe("account filters", () => {
  const groups = {
    folders: [
      { id: "work", name: "Work" },
      { id: "ops", name: "Work/Ops" },
    ],
    organizations: [
      { id: "north", name: "North" },
      { id: "south", name: "South" },
    ],
    collections: [
      { id: "n", organizationId: "north", name: "Servers" },
      { id: "s", organizationId: "south", name: "Servers" },
    ],
  }
  const account = vault("team", {
    groups,
    logins: ["north", "south"].map((org, index) => ({
      id: org,
      title: org,
      username: "admin",
      grouping: {
        folderId: "ops",
        organizationId: org,
        collectionIds: [index ? "s" : "n"],
      },
    })),
  })

  it("intersects a folder subtree with the selected organization's collection", () => {
    const filter = { folder: "work", owner: "north", collection: "n" }
    expect(narrowed(account, filter).logins.map((login) => login.id)).toEqual([
      "north",
    ])
    expect(
      validFilter(account, { ...filter, owner: MY_VAULT }).collection,
    ).toBeNull()
    expect(
      validFilter(account, { ...filter, owner: "south" }).collection,
    ).toBeNull()
  })
  it("drops settings that no longer exist after a sync", () => {
    const removed = { folder: "missing", owner: "removed", collection: "gone" }
    expect(narrowed(account, removed)).toBe(account)
    expect(validFilter(account, removed)).toEqual({
      folder: null,
      owner: null,
      collection: null,
    })
  })
})
