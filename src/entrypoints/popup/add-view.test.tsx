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
import type { SaveTarget } from "@/background/api"
import { Toaster } from "@/components/ui/toast"
import { RequestError } from "@/lib/messaging"
import { AddView } from "./add-view"
import { NoteForm } from "./note-form"
import { loadAddDraft, saveAddDraft } from "./view-cache"

const background = vi.hoisted(() => ({
  target: null as SaveTarget | null,
  noteTargets: [] as SaveTarget[],
  saveLogin: vi.fn(async (_payload: { attempt?: string }) => null),
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string, payload: { attempt?: string }) => {
    if (type === "popup.saveLogin") return background.saveLogin(payload)
    switch (type) {
      case "popup.noteTargets":
        return background.noteTargets
      case "popup.state":
        return { page: { url: "https://example.com/login" }, vaults: [] }
      case "popup.saveTargets":
        return {
          targets: [background.target],
          unsupported: [],
          defaultTarget: background.target?.id ?? null,
        }
      case "popup.groups":
        return { organizations: [], folders: [], collections: [] }
      default:
        return null
    }
  },
}))

const ACCOUNT: SaveTarget = {
  id: "bitwarden:a",
  kind: "bitwarden",
  label: "someone@example.com",
  status: "ready",
}

const PASSWORDS: SaveTarget = {
  id: "apple",
  kind: "apple",
  label: "Passwords",
  status: "ready",
}

/** Renders the add view for `target` and types a user name without a password. */
async function addUsernameOnly(target: SaveTarget) {
  background.target = target
  render(
    <Toaster>
      <AddView onBack={() => {}} onDone={() => {}} />
    </Toaster>,
  )
  fireEvent.change(await screen.findByLabelText("Username"), {
    target: { value: "alice" },
  })
  // The saved-to choice settles once the save targets arrive.
  await screen.findByText(target.label)
}

const saveButton = () => screen.getByRole("button", { name: "Save" })

beforeEach(() => {
  fakeBrowser.reset()
  background.noteTargets = []
})
afterEach(cleanup)

describe("adding a login", () => {
  it("warns before handing a blank username or a test subdomain to Passwords", async () => {
    await addUsernameOnly(PASSWORDS)
    fireEvent.change(screen.getByLabelText("Website"), {
      target: { value: "https://demo.example.test:8443/login" },
    })
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "test-value" },
    })
    expect(screen.queryByText(/may ask for a username/)).toBeNull()
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "" },
    })
    expect(await screen.findByText(/may ask for a username/)).toBeTruthy()
    expect(screen.getByText(/local or reserved/)).toBeTruthy()
    expect(screen.getByText(/website is demo.example.test/)).toBeTruthy()
    expect(saveButton().hasAttribute("disabled")).toBe(false)
  })

  it("says which login it saved and goes back", async () => {
    background.target = ACCOUNT
    const onDone = vi.fn()
    render(
      <Toaster>
        <AddView onBack={() => {}} onDone={onDone} />
      </Toaster>,
    )
    fireEvent.change(await screen.findByLabelText("Username"), {
      target: { value: "alice" },
    })
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct horse" },
    })
    await screen.findByText(ACCOUNT.label)

    fireEvent.click(saveButton())

    expect(await screen.findByText("Saved example.com.")).toBeTruthy()
    expect(onDone).toHaveBeenCalledOnce()
  })

  it("says which secure note it saved, by the name the vault keeps", async () => {
    const onDone = vi.fn()
    render(
      <Toaster>
        <NoteForm
          target={{ mode: "create", targets: [ACCOUNT] }}
          onDone={onDone}
        />
      </Toaster>,
    )
    // The vault saves the name without the spaces around it.
    fireEvent.change(await screen.findByLabelText("Name"), {
      target: { value: " Door code " },
    })

    fireEvent.click(saveButton())

    expect(await screen.findByText("Saved Door code.")).toBeTruthy()
    expect(onDone).toHaveBeenCalledOnce()
  })

  it("follows what the chosen vault says it needs and keeps", async () => {
    await addUsernameOnly({
      ...ACCOUNT,
      keepsLoginDetails: false,
      needsPassword: true,
    })

    expect(saveButton().hasAttribute("disabled")).toBe(true)
    expect(screen.getByLabelText("Password").hasAttribute("required")).toBe(
      true,
    )
    expect(screen.queryByLabelText("Name")).toBeNull()

    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct horse" },
    })
    await waitFor(() =>
      expect(saveButton().hasAttribute("disabled")).toBe(false),
    )
  })

  it("falls back to the vault's kind when an older background sends no traits", async () => {
    await addUsernameOnly(ACCOUNT)
    expect(saveButton().hasAttribute("disabled")).toBe(false)
    expect(await screen.findByLabelText("Name")).not.toBeNull()
    cleanup()

    await addUsernameOnly(PASSWORDS)
    expect(saveButton().hasAttribute("disabled")).toBe(true)
    expect(screen.queryByLabelText("Name")).toBeNull()
  })
})

describe("saving a login draft again", () => {
  beforeEach(() => background.saveLogin.mockClear())

  it("names the same save attempt in a popup opened again, so a copy the cut-short Save stored is found", async () => {
    background.target = ACCOUNT
    background.saveLogin.mockRejectedValueOnce(
      new RequestError("The message channel closed", "interrupted"),
    )
    const openPopup = () =>
      render(
        <Toaster>
          <AddView onBack={() => {}} onDone={() => {}} />
        </Toaster>,
      )
    openPopup()
    fireEvent.change(await screen.findByLabelText("Username"), {
      target: { value: "alice" },
    })
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct horse" },
    })
    await screen.findByText(ACCOUNT.label)
    fireEvent.click(saveButton())
    await screen.findByText("The action was interrupted.")
    cleanup()

    openPopup()
    await screen.findByDisplayValue("alice")
    await screen.findByText(ACCOUNT.label)
    fireEvent.click(saveButton())

    await waitFor(() => expect(background.saveLogin).toHaveBeenCalledTimes(2))
    const [cutShort, retry] = background.saveLogin.mock.calls.map(
      ([payload]) => payload.attempt,
    )
    expect(cutShort).toEqual(expect.any(String))
    expect(retry).toBe(cutShort)
  })

  it("keeps the draft for one account when Add opens on a note of another", async () => {
    background.target = ACCOUNT
    background.noteTargets = [ACCOUNT]
    const draft = {
      initialVault: "bitwarden:other",
      site: "example.com",
      username: "alice",
      password: "correct horse",
      vaultId: "bitwarden:other",
      folderId: null,
      details: { name: "", notes: "", totp: "", customFields: [] },
    }
    await saveAddDraft(draft)
    render(
      <Toaster>
        <AddView
          onBack={() => {}}
          onDone={() => {}}
          vaultId={ACCOUNT.id}
          startWithNote
        />
      </Toaster>,
    )
    await screen.findByLabelText("Name")
    await screen.findByText(ACCOUNT.label)
    expect(await loadAddDraft()).toEqual(draft)
  })
})
