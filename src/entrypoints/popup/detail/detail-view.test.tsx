// @vitest-environment happy-dom

import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  findButton,
  findMenuItem,
  queryButton,
  render,
  renderWithToasts,
} from "@/components/keyward/test-support"
import { announceCodeChange } from "@/lib/popup-session"
import type { LoginDetails } from "@/lib/providers/types"
import { background, PERSONAL, requested } from "../test-support"
import { DetailView } from "./detail-view"
import { WebsitesSection } from "./login-sections"
import { NoteView } from "./note-view"

const DETAILS: LoginDetails = {
  username: "alice",
  name: "Team portal",
  uris: ["https://portal.example.com"],
  hasCode: false,
  secretsWithheld: false,
  editable: true,
}

/** Presses Delete and confirms it in the dialog from the keyboard, once the details offer it. */
async function deleteFromDetails() {
  fireEvent.click(await findButton("More actions"))
  fireEvent.click(await findMenuItem("Move to trash"))
  const dialog = await screen.findByRole("alertdialog")
  fireEvent.click(within(dialog).getByRole("button", { name: "Move to trash" }))
}

it("opens hosts with ports, respecting explicit schemes and excluding app links", () => {
  vi.spyOn(window, "close").mockImplementation(() => {})
  const create = vi.spyOn(fakeBrowser.tabs, "create")
  render(
    <WebsitesSection
      uris={[
        "nas.example:8443/login",
        "localhost:3000",
        "https://localhost:8000",
        "androidapp://example",
        "mailto:a@example.com",
        "javascript:alert(1)",
      ]}
      pageHost={undefined}
      onLinkToPage={() => {}}
    />,
  )
  const buttons = screen.getAllByRole("button", { name: "Open website" })
  for (const button of buttons) fireEvent.click(button)
  expect(create.mock.calls).toEqual([
    [{ url: "https://nas.example:8443/login" }],
    [{ url: "http://localhost:3000/" }],
    [{ url: "https://localhost:8000/" }],
  ])
})

it("discards an old code response on a push without asking for another code", async () => {
  const pending = Promise.withResolvers<{ code: string }>()
  background.answer = (type) => {
    if (type === "popup.details") return { ...DETAILS, hasCode: true }
    if (type === "popup.oneTimeCode") return pending.promise
    return null
  }
  renderWithToasts(
    <DetailView
      vault={{ ...PERSONAL, id: "apple", kind: "apple", label: "Passwords" }}
      login={{ id: "login", username: "sample", title: "Team portal" }}
      onBack={() => {}}
      onDone={() => {}}
      onEdit={() => {}}
      onTransfer={() => {}}
      onPasswordHistory={() => {}}
      onEditCredentials={() => {}}
    />,
  )
  const show = { name: "Show verification code" }
  fireEvent.click(await screen.findByRole("button", show))
  await act(async () => announceCodeChange())
  await act(async () => pending.resolve({ code: "123456" }))
  await screen.findByRole("button", show)
  expect(queryButton("Hide verification code")).toBeNull()
  expect(requested("popup.oneTimeCode")).toHaveLength(1)
  expect(requested("popup.details")).toHaveLength(2)
})

describe("deleting from the details", () => {
  it("undoes a trash move for the same login in the same vault", async () => {
    background.answer = (type) => (type === "popup.details" ? DETAILS : null)
    const onDone = vi.fn()
    renderWithToasts(
      <DetailView
        vault={PERSONAL}
        login={{ id: "login", username: "alice", title: "Team portal" }}
        onBack={() => {}}
        onDone={onDone}
        onEdit={() => {}}
        onTransfer={() => {}}
        onPasswordHistory={() => {}}
        onEditCredentials={() => {}}
      />,
    )

    await deleteFromDetails()

    expect(
      await screen.findByText("Moved Team portal to the trash."),
    ).toBeTruthy()
    expect(requested("popup.removeLogin")).toEqual([
      ["popup.removeLogin", { vaultId: PERSONAL.id, loginId: "login" }],
    ])
    fireEvent.click(await findButton("Undo"))
    await screen.findByText("Restored Team portal.")
    expect(requested("popup.restoreItem")).toEqual([
      ["popup.restoreItem", { vaultId: PERSONAL.id, itemId: "login" }],
    ])
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce())
  })

  it("says that a deleted note moved to the trash", async () => {
    background.answer = (type) =>
      type === "popup.note"
        ? {
            name: "Recovery codes",
            text: "code-1111",
            withheld: false,
            editable: true,
          }
        : null
    renderWithToasts(
      <NoteView
        vault={PERSONAL}
        note={{ id: "note", name: "Recovery codes" }}
        onBack={() => {}}
        onDone={() => {}}
        onEdit={() => {}}
        onTransfer={() => {}}
      />,
    )

    await deleteFromDetails()

    expect(
      await screen.findByText("Moved Recovery codes to the trash."),
    ).toBeTruthy()
    expect(requested("popup.removeNote")).toHaveLength(1)
  })
})

describe("removing a passkey", () => {
  const passkey = (credentialId: string, rpId: string) => ({
    credentialId,
    rpId,
    userName: "alice",
    userDisplayName: "Alice",
    creationDate: "2026-11-01T10:00:00Z",
  })

  it("removes a passkey once the dialog is confirmed, and moves the focus on to the next one", async () => {
    background.answer = (type) =>
      type === "popup.details"
        ? {
            ...DETAILS,
            passkeys: [
              passkey("one", "one.example.com"),
              passkey("two", "two.example.com"),
            ],
          }
        : null
    renderWithToasts(
      <DetailView
        vault={PERSONAL}
        login={{ id: "login", username: "alice", title: "Team portal" }}
        onBack={() => {}}
        onDone={() => {}}
        onEdit={() => {}}
        onTransfer={() => {}}
        onPasswordHistory={() => {}}
        onEditCredentials={() => {}}
      />,
    )
    const [first, second] = await screen.findAllByRole("button", {
      name: "Remove passkey",
    })
    if (!first || !second) throw new Error("Two passkeys are listed")

    first.focus()
    fireEvent.click(first, { detail: 1 })
    const dialog = await screen.findByRole("alertdialog", {
      name: "Remove the passkey for one.example.com?",
    })
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(dialog).getByRole("button", { name: "Cancel" }),
      ),
    )
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    })
    await waitFor(() => expect(document.activeElement).toBe(first))
    expect(requested("popup.removePasskey")).toHaveLength(0)

    fireEvent.click(first, { detail: 1 })
    const confirming = await screen.findByRole("alertdialog")
    fireEvent.click(within(confirming).getByRole("button", { name: "Remove" }))

    expect(await screen.findByText("Passkey removed.")).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(second))
    expect(requested("popup.removePasskey")).toHaveLength(1)
  })
})
