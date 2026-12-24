// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { Toaster } from "@/components/ui/toast"
import type { LoginDetails, VaultInfo } from "@/lib/providers/types"
import { DetailView } from "./detail-view"
import { WebsitesSection } from "./login-sections"
import { NoteView } from "./note-view"

/** What the view asks the background, and how the test answers. */
const background = vi.hoisted(() => ({
  requests: [] as string[],
  answer: (_type: string): unknown => null,
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => {
    background.requests.push(type)
    return background.answer(type)
  },
}))

const PERSONAL: VaultInfo = {
  id: "bw",
  kind: "bitwarden",
  label: "Personal",
  status: "ready",
}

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
  fireEvent.click(await screen.findByRole("button", { name: "More actions" }))
  fireEvent.click(
    await screen.findByRole("menuitem", { name: "Move to trash" }),
  )
  const dialog = await screen.findByRole("alertdialog")
  fireEvent.click(within(dialog).getByRole("button", { name: "Move to trash" }))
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

describe("deleting from the details", () => {
  it("says that a deleted login moved to the trash", async () => {
    background.answer = (type) => (type === "popup.details" ? DETAILS : null)
    const onDone = vi.fn()
    render(
      <Toaster>
        <DetailView
          vault={PERSONAL}
          login={{ id: "login", username: "alice", title: "Team portal" }}
          onBack={() => {}}
          onDone={onDone}
          onEdit={() => {}}
          onTransfer={() => {}}
          onPasswordHistory={() => {}}
          onEditCredentials={() => {}}
        />
      </Toaster>,
    )

    await deleteFromDetails()

    expect(
      await screen.findByText("Moved Team portal to the trash."),
    ).toBeTruthy()
    expect(background.requests).toContain("popup.removeLogin")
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
    render(
      <Toaster>
        <NoteView
          vault={PERSONAL}
          note={{ id: "note", name: "Recovery codes" }}
          onBack={() => {}}
          onDone={() => {}}
          onEdit={() => {}}
          onTransfer={() => {}}
        />
      </Toaster>,
    )

    await deleteFromDetails()

    expect(
      await screen.findByText("Moved Recovery codes to the trash."),
    ).toBeTruthy()
    expect(background.requests).toContain("popup.removeNote")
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
    render(
      <Toaster>
        <DetailView
          vault={PERSONAL}
          login={{ id: "login", username: "alice", title: "Team portal" }}
          onBack={() => {}}
          onDone={() => {}}
          onEdit={() => {}}
          onTransfer={() => {}}
          onPasswordHistory={() => {}}
          onEditCredentials={() => {}}
        />
      </Toaster>,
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
    expect(background.requests).not.toContain("popup.removePasskey")

    fireEvent.click(first, { detail: 1 })
    const confirming = await screen.findByRole("alertdialog")
    fireEvent.click(within(confirming).getByRole("button", { name: "Remove" }))

    expect(await screen.findByText("Passkey removed.")).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(second))
    expect(background.requests).toContain("popup.removePasskey")
  })
})
