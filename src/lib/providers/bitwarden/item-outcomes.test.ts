import { describe, expect, it } from "vitest"
import { applyOutcome, savedItem } from "./item-outcomes"

const NOW = new Date("2026-12-05T10:00:00.000Z")

function syncWith(ciphers: Record<string, unknown>[]) {
  return { Profile: {}, Folders: [], Ciphers: ciphers }
}

const stored = {
  Id: "login-1",
  Type: 1,
  Name: "2.old-name",
  FolderId: "folder-1",
  Favorite: false,
  Edit: true,
  CollectionIds: [],
}

describe("applyOutcome", () => {
  it("replaces the stored item with the server's copy, keeping what the reply leaves out", () => {
    const reply = { id: "login-1", type: 1, name: "2.new-name", favorite: true }

    const applied = applyOutcome(
      syncWith([stored, { Id: "login-2", Type: 1 }]),
      savedItem(reply, "login-1"),
      NOW,
    )

    expect(applied?.cipher).toEqual({
      ...reply,
      FolderId: "folder-1",
      Edit: true,
      CollectionIds: [],
    })
    expect(applied?.data.Ciphers).toEqual([
      applied?.cipher,
      { Id: "login-2", Type: 1 },
    ])
  })

  it("takes a field the reply leaves out as unset when it belongs to the item", () => {
    const trashed = { ...stored, DeletedDate: "2026-12-01T00:00:00.000Z" }
    const { DeletedDate: _restored, ...reply } = trashed

    const applied = applyOutcome(
      syncWith([trashed]),
      savedItem(reply, "login-1"),
      NOW,
    )

    expect(applied?.cipher).not.toHaveProperty("DeletedDate")
  })

  it("adds a new item and moves a trashed one to the trash", () => {
    const created = applyOutcome(
      syncWith([stored]),
      savedItem({ Id: "login-3", Type: 1, Name: "2.created" }),
      NOW,
    )
    expect(created?.data.Ciphers).toEqual([
      stored,
      { Id: "login-3", Type: 1, Name: "2.created" },
    ])

    const trashed = applyOutcome(
      syncWith([{ ...stored, deletedDate: null }]),
      { kind: "trashed", id: "login-1" },
      NOW,
    )
    expect(trashed?.cipher).toEqual({
      ...stored,
      DeletedDate: NOW.toISOString(),
    })
  })

  it("leaves a purged item out", () => {
    const applied = applyOutcome(
      syncWith([stored, { Id: "login-2", Type: 1 }]),
      { kind: "purged", id: "login-1" },
      NOW,
    )

    expect(applied).toMatchObject({ id: "login-1", cipher: null })
    expect(applied?.data.Ciphers).toEqual([{ Id: "login-2", Type: 1 }])
  })

  it("applies nothing it cannot place", () => {
    const data = syncWith([stored])
    const sharedWithoutCollections = {
      Id: "login-4",
      Type: 1,
      OrganizationId: "org-1",
    }

    expect(applyOutcome(data, savedItem({}, "login-1"), NOW)).toBeNull()
    expect(
      applyOutcome(data, savedItem({ ...stored, Id: "other" }, "login-1"), NOW),
    ).toBeNull()
    expect(
      applyOutcome(data, savedItem(sharedWithoutCollections), NOW),
    ).toBeNull()
    expect(
      applyOutcome(data, { kind: "trashed", id: "missing" }, NOW),
    ).toBeNull()
    expect(
      applyOutcome({ Profile: {} }, { kind: "purged", id: "login-1" }, NOW),
    ).toBeNull()
  })

  it("applies no reply without an item type and no purge of an item it does not have", () => {
    const data = syncWith([stored])

    expect(applyOutcome(data, savedItem({ Id: "login-5" }), NOW)).toBeNull()
    expect(
      applyOutcome(data, { kind: "purged", id: "missing" }, NOW),
    ).toBeNull()
  })
})
