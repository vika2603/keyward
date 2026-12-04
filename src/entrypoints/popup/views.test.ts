import { describe, expect, it } from "vitest"
import type { VaultInfo } from "@/lib/providers/types"
import { storedItemView } from "./views"

const VAULT: VaultInfo = {
  id: "bitwarden:personal",
  kind: "bitwarden",
  label: "me@example.com",
  status: "ready",
}

describe("storedItemView", () => {
  it("opens a note from the trash as a note that says it is in the trash", () => {
    const trashed = { editable: true, deletedAt: 1_700_000_000_000 }
    expect(
      storedItemView(
        VAULT,
        { id: "note-1", kind: "note", name: "Door code", ...trashed },
        { trashed },
      ),
    ).toEqual({
      name: "note",
      vault: VAULT,
      note: { id: "note-1", name: "Door code" },
      trashed,
    })
  })

  it("opens an archived login without a user name as a login detail", () => {
    const archived = { editable: false }
    expect(
      storedItemView(
        VAULT,
        {
          id: "login-1",
          kind: "login",
          name: "Example",
          host: "example.com",
          ...archived,
        },
        { archived },
      ),
    ).toEqual({
      name: "detail",
      vault: VAULT,
      login: {
        id: "login-1",
        username: "",
        title: "Example",
        host: "example.com",
      },
      archived,
    })
  })
})
