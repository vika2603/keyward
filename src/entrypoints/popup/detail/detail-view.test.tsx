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
import type { LoginDetails, VaultInfo } from "@/lib/providers/types"
import { DetailView } from "./detail-view"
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

/** Presses Delete and then its confirmation, once the details offer them. */
async function deleteFromDetails() {
  fireEvent.click(await screen.findByRole("button", { name: "Delete" }))
  fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }))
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

describe("deleting from the details", () => {
  it("says that a deleted login moved to the trash", async () => {
    background.answer = (type) => (type === "popup.details" ? DETAILS : null)
    const onBack = vi.fn()
    render(
      <Toaster>
        <DetailView
          vault={PERSONAL}
          login={{ id: "login", username: "alice", title: "Team portal" }}
          onBack={onBack}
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
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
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
