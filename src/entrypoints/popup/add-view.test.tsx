// @vitest-environment happy-dom

import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SaveTarget } from "@/background/api"
import {
  changeValue,
  getButton,
  renderWithToasts,
} from "@/components/keyward/test-support"
import { RequestError } from "@/lib/messaging"
import {
  bitwardenAccount,
  passwordsAccount,
} from "@/lib/providers/test-support"
import { AddView } from "./add-view"
import { NoteForm } from "./note-form"
import { background, requested } from "./test-support"
import { loadAddDraft, saveAddDraft } from "./view-cache"

const ACCOUNT = bitwardenAccount("bitwarden:a", "someone@example.com")

const PASSWORDS = passwordsAccount()

const saveButton = () => getButton("Save")
const saveLogin = vi.fn(async () => null)
let target: SaveTarget
let noteTargets: SaveTarget[]

beforeEach(() => {
  target = ACCOUNT
  noteTargets = []
  saveLogin.mockReset()
  background.answer = (type) => {
    switch (type) {
      case "popup.saveLogin":
        return saveLogin()
      case "popup.noteTargets":
        return noteTargets
      case "popup.state":
        return {
          page: { url: "https://example.com/login", host: "example.com" },
          vaults: [],
        }
      case "popup.saveTargets":
        return { targets: [target], unsupported: [], defaultTarget: target.id }
      case "popup.groups":
        return { organizations: [], folders: [], collections: [] }
      default:
        return null
    }
  }
})

async function openAdd(vault: SaveTarget) {
  target = vault
  const onDone = vi.fn()
  renderWithToasts(<AddView onBack={() => {}} onDone={onDone} />)
  await screen.findByText(vault.label)
  return onDone
}

async function addUsernameOnly(vault: SaveTarget) {
  const onDone = await openAdd(vault)
  changeValue(screen.getByLabelText("Username"), "alice")
  return onDone
}

describe("adding a login", () => {
  it("warns before handing a blank username or a test subdomain to Passwords", async () => {
    await addUsernameOnly(PASSWORDS)
    changeValue(
      screen.getByLabelText("Website"),
      "https://demo.example.test:8443/login",
    )
    changeValue(screen.getByLabelText("Password"), "test-value")
    expect(screen.queryByText(/may ask for a username/)).toBeNull()
    changeValue(screen.getByLabelText("Username"), "")
    expect(await screen.findByText(/may ask for a username/)).toBeTruthy()
    expect(screen.getByText(/local or reserved/)).toBeTruthy()
    expect(screen.getByText(/website is demo.example.test/)).toBeTruthy()
    expect(saveButton().hasAttribute("disabled")).toBe(false)
  })

  it("says which login it saved and goes back", async () => {
    const onDone = await addUsernameOnly(ACCOUNT)
    const password = screen.getByLabelText("Password")
    changeValue(password, "correct horse")
    fireEvent.click(saveButton())
    await screen.findByText("Saved example.com.")
    expect(requested("popup.saveLogin")).toMatchObject([
      [
        "popup.saveLogin",
        { vaultId: ACCOUNT.id, username: "alice", password: "correct horse" },
      ],
    ])
    expect(await loadAddDraft()).toBeNull()
    expect(onDone).toHaveBeenCalledOnce()
  })

  it("says which secure note it saved, by the name the vault keeps", async () => {
    const onDone = vi.fn()
    renderWithToasts(
      <NoteForm
        target={{ mode: "create", targets: [ACCOUNT] }}
        onDone={onDone}
      />,
    )
    // The vault saves the name without the spaces around it.
    changeValue(await screen.findByLabelText("Name"), " Door code ")

    fireEvent.click(saveButton())

    await screen.findByText("Saved Door code.")
    expect(requested("popup.saveNote")).toMatchObject([
      [
        "popup.saveNote",
        { vaultId: ACCOUNT.id, note: { name: " Door code " } },
      ],
    ])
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

    changeValue(screen.getByLabelText("Password"), "correct horse")
    await waitFor(() =>
      expect(saveButton().hasAttribute("disabled")).toBe(false),
    )
  })

  it("falls back to the vault's kind when an older background sends no traits", async () => {
    await addUsernameOnly(ACCOUNT)
    expect(saveButton().hasAttribute("disabled")).toBe(false)
    await waitFor(async () =>
      expect((await loadAddDraft())?.username).toBe("alice"),
    )
    changeValue(screen.getByLabelText("Username"), "")
    await waitFor(async () => expect(await loadAddDraft()).toBeNull())
    expect(await screen.findByLabelText("Name")).not.toBeNull()
    cleanup()

    await addUsernameOnly(PASSWORDS)
    expect(saveButton().hasAttribute("disabled")).toBe(true)
    expect(screen.queryByLabelText("Name")).toBeNull()
  })
})

describe("saving a login draft again", () => {
  it("names the same save attempt in a popup opened again, so a copy the cut-short Save stored is found", async () => {
    saveLogin.mockRejectedValueOnce(
      new RequestError("The message channel closed", "interrupted"),
    )
    await addUsernameOnly(ACCOUNT)
    changeValue(screen.getByLabelText("Password"), "correct horse")
    fireEvent.click(saveButton())
    await screen.findByText("The action was interrupted.")
    cleanup()
    await openAdd(ACCOUNT)
    await screen.findByDisplayValue("alice")
    fireEvent.click(saveButton())
    await screen.findByText("Saved example.com.")
    const attempts = requested("popup.saveLogin")
    expect(attempts).toHaveLength(2)
    expect(attempts[0]).toMatchObject([
      "popup.saveLogin",
      { attempt: expect.any(String), vaultId: ACCOUNT.id, username: "alice" },
    ])
    expect(attempts[1]).toEqual(attempts[0])
  })

  it("keeps the draft for one account when Add opens on a note of another", async () => {
    noteTargets = [ACCOUNT]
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
    renderWithToasts(
      <AddView
        onBack={() => {}}
        onDone={() => {}}
        vaultId={ACCOUNT.id}
        startWithNote
      />,
    )
    await screen.findByLabelText("Name")
    await screen.findByText(ACCOUNT.label)
    expect(await loadAddDraft()).toEqual(draft)
  })
})
