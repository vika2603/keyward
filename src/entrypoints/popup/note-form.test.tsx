// @vitest-environment happy-dom

import { cleanup, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, renderWithToasts } from "@/components/keyward/test-support"
import { t } from "@/lib/i18n"
import { RequestError } from "@/lib/messaging"
import { bitwardenAccount } from "@/lib/providers/test-support"
import { NoteForm } from "./note-form"
import { background } from "./test-support"
import { saveNoteDraft } from "./view-cache"

const ACCOUNT = bitwardenAccount("bitwarden:a", "someone@example.com")

const NOTE = { id: "note-1", name: "Door code" }

beforeEach(() => {
  background.answer = (type) => {
    if (type === "popup.editableNote")
      return { name: "Door code", text: "1234", customFields: [] }
    if (type === "popup.groups")
      return {
        organizations: [{ id: "org-1", name: "Team" }],
        folders: [{ id: "folder-1", name: "Home" }],
        collections: [],
      }
    return null
  }
})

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
    background.answer = (type) => {
      if (type === "popup.editableNote")
        throw new RequestError("The message channel closed", "interrupted")
      return null
    }
    const onDone = vi.fn()
    const onCancel = vi.fn()
    renderWithToasts(
      <NoteForm
        target={{ mode: "edit", vault: ACCOUNT, note: NOTE }}
        onDone={onDone}
        onCancel={onCancel}
      />,
    )

    expect(await screen.findByText("The action was interrupted.")).toBeTruthy()
    await waitFor(() => expect(onCancel).toHaveBeenCalledOnce())
    expect(onDone).not.toHaveBeenCalled()
  })
})
