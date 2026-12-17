// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { Toaster } from "@/components/ui/toast"
import { t } from "@/lib/i18n"
import { RequestError } from "@/lib/messaging"
import type { VaultInfo } from "@/lib/providers/types"
import { NoteForm } from "./note-form"
import { saveNoteDraft } from "./view-cache"

const background = vi.hoisted(() => ({
  editableNote: vi.fn(async () => ({
    name: "Door code",
    text: "1234",
    customFields: [],
  })),
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => {
    switch (type) {
      case "popup.editableNote":
        return background.editableNote()
      case "popup.groups":
        return {
          organizations: [{ id: "org-1", name: "Team" }],
          folders: [{ id: "folder-1", name: "Home" }],
          collections: [],
        }
      default:
        return null
    }
  },
}))

const ACCOUNT: VaultInfo = {
  id: "bitwarden:a",
  kind: "bitwarden",
  label: "someone@example.com",
  status: "ready",
}

const NOTE = { id: "note-1", name: "Door code" }

beforeEach(() => {
  fakeBrowser.reset()
  background.editableNote.mockClear()
})
afterEach(cleanup)

describe("NoteForm", () => {
  it("does not reopen a new note in a different vault when its destination is gone", async () => {
    await saveNoteDraft(
      "new",
      { name: "Private memo", text: "original", customFields: [] },
      "bitwarden:b",
    )
    render(
      <NoteForm
        target={{ mode: "create", targets: [ACCOUNT] }}
        onDone={() => {}}
      />,
    )
    await screen.findAllByLabelText(t("popup.add.folder"))
    expect(screen.queryByDisplayValue("original")).toBeNull()
    cleanup()
    render(
      <NoteForm
        target={{
          mode: "create",
          targets: [
            ACCOUNT,
            { ...ACCOUNT, id: "bitwarden:b", label: "Second" },
          ],
        }}
        onDone={() => {}}
      />,
    )
    expect(await screen.findByDisplayValue("original")).toBeTruthy()
    expect(await screen.findByText("Second")).toBeTruthy()
  })
  it("edits the note as loaded, in its folder, and picks an owner only for a new note", async () => {
    render(
      <NoteForm
        target={{ mode: "edit", vault: ACCOUNT, note: NOTE }}
        onDone={() => {}}
      />,
    )
    expect(await screen.findByDisplayValue("Door code")).toBeTruthy()
    await screen.findAllByLabelText(t("popup.add.folder"))
    expect(screen.queryAllByLabelText(t("popup.add.owner"))).toEqual([])
    cleanup()

    render(
      <NoteForm
        target={{ mode: "create", targets: [ACCOUNT] }}
        onDone={() => {}}
      />,
    )
    await screen.findAllByLabelText(t("popup.add.folder"))
    expect(screen.getAllByLabelText(t("popup.add.owner"))).not.toEqual([])
  })

  it("leaves through Cancel with the failure when the note cannot be loaded", async () => {
    background.editableNote.mockRejectedValueOnce(
      new RequestError("The message channel closed", "interrupted"),
    )
    const onDone = vi.fn()
    const onCancel = vi.fn()
    render(
      <Toaster>
        <NoteForm
          target={{ mode: "edit", vault: ACCOUNT, note: NOTE }}
          onDone={onDone}
          onCancel={onCancel}
        />
      </Toaster>,
    )

    expect(await screen.findByText("The action was interrupted.")).toBeTruthy()
    await waitFor(() => expect(onCancel).toHaveBeenCalledOnce())
    expect(onDone).not.toHaveBeenCalled()
  })
})
