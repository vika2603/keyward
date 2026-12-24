// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { Toaster } from "@/components/ui/toast"
import { generateForHost } from "@/lib/password-profile"
import { VIEW_CACHE_KEY } from "@/lib/popup-session"
import type {
  EditableLogin,
  EditableNote,
  VaultInfo,
} from "@/lib/providers/types"
import { MatchType } from "@/lib/settings"
import { EditView } from "./edit-view"
import { NoteForm } from "./note-form"

/** What the view asks the background. */
const background = vi.hoisted(() => ({ requests: [] as string[] }))

vi.mock("@/lib/password-profile", () => ({ generateForHost: vi.fn() }))

const SAVED_LOGIN: EditableLogin = {
  name: "Example",
  username: "alice",
  password: "correct horse",
  uris: [{ uri: "https://example.com", match: null }],
  notes: "",
  totp: "",
  customFields: [],
}

const SAVED_NOTE: EditableNote = {
  name: "Door code",
  text: "1234",
  customFields: [],
}

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => {
    background.requests.push(type)
    if (type === "popup.editable") return SAVED_LOGIN
    if (type === "popup.editableNote") return SAVED_NOTE
    if (type === "popup.folders") return []
    return null
  },
}))

const PERSONAL: VaultInfo = {
  id: "bw",
  kind: "bitwarden",
  label: "Personal",
  status: "ready",
}

function renderEdit(onDone: () => void) {
  render(
    <Toaster>
      <EditView
        vault={PERSONAL}
        login={{ id: "login", username: "alice", title: "Example" }}
        onBack={onDone}
        onDone={onDone}
      />
    </Toaster>,
  )
}

function renderNoteEdit(onDone: () => void) {
  render(
    <Toaster>
      <NoteForm
        target={{
          mode: "edit",
          vault: PERSONAL,
          note: { id: "note", name: "Door code" },
        }}
        onDone={onDone}
        onCancel={onDone}
      />
    </Toaster>,
  )
}

/** Types a new name and leaves with the button named `exit`, then opens the form again. */
async function abandonName(
  open: (onDone: () => void) => void,
  exit: string,
): Promise<HTMLInputElement> {
  const left = vi.fn()
  open(left)
  fireEvent.change(await screen.findByDisplayValue(/Example|Door code/), {
    target: { value: "Abandoned" },
  })
  fireEvent.click(screen.getByRole("button", { name: exit }))
  await waitFor(() => expect(left).toHaveBeenCalledOnce())
  cleanup()

  open(() => {})
  const name = await screen.findByLabelText("Name")
  if (!(name instanceof HTMLInputElement)) throw new Error("No name field")
  return name
}

beforeEach(() => {
  fakeBrowser.reset()
  background.requests = []
  // Site icons come from the browser's favicon cache, which a test does not have.
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("leaving an edit without saving", () => {
  it.each(["Cancel", "Back"])(
    "drops a login's change on %s, so Edit opens on the saved login",
    async (exit) => {
      const name = await abandonName(renderEdit, exit)

      await waitFor(() => expect(name.value).toBe("Example"))
    },
  )

  it("drops a note's change on Cancel, so the form opens on the saved note", async () => {
    const name = await abandonName(renderNoteEdit, "Cancel")

    await waitFor(() => expect(name.value).toBe("Door code"))
  })
})

it("restores older draft addresses and uses the first literal website only when generating", async () => {
  await fakeBrowser.storage.session.set({
    [VIEW_CACHE_KEY]: {
      savedAt: Date.now(),
      editDrafts: {
        "bw:login": {
          ...SAVED_LOGIN,
          uris: [
            {
              uri: "https://pattern.example",
              match: MatchType.RegularExpression,
            },
            "https://draft.example/login",
            "https://another.example",
          ],
        },
      },
    },
  })
  vi.mocked(generateForHost).mockResolvedValue("new-password")
  renderEdit(vi.fn())
  await screen.findByDisplayValue("https://draft.example/login")
  expect(generateForHost).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Generate password" }))
  await screen.findByDisplayValue("new-password")
  expect(generateForHost).toHaveBeenCalledWith("draft.example")
})

describe("saving an edit", () => {
  it("says that the login was updated", async () => {
    const onDone = vi.fn()
    renderEdit(onDone)
    await screen.findByDisplayValue("Example")

    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    expect(await screen.findByText("Login updated.")).toBeTruthy()
    expect(onDone).toHaveBeenCalledOnce()
  })

  it("says which note it saved", async () => {
    const onDone = vi.fn()
    renderNoteEdit(onDone)
    await screen.findByDisplayValue("Door code")

    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    expect(await screen.findByText("Saved Door code.")).toBeTruthy()
    expect(onDone).toHaveBeenCalledOnce()
  })
})
