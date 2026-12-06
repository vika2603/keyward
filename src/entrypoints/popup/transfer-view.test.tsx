// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { TransferTarget } from "@/background/api"
import { Toaster } from "@/components/ui/toast"
import { t } from "@/lib/i18n"
import { RequestError } from "@/lib/messaging"
import type { VaultInfo } from "@/lib/providers/types"
import { TransferNoteView, TransferView } from "./transfer-view"

const PERSONAL: VaultInfo = {
  id: "bitwarden:personal",
  kind: "bitwarden",
  label: "Personal",
  status: "ready",
}
const WORK: VaultInfo = {
  id: "bitwarden:work",
  kind: "bitwarden",
  label: "Work",
  status: "ready",
}

/** What the view asks the background, and what a transfer answers. */
const background = vi.hoisted(() => ({
  transfers: [] as string[],
  attempts: [] as unknown[],
  transferResult: {} as unknown,
  offersPasswordsCodeSetup: false,
  lastTransfer: null as unknown,
  /** Transfers that fail, as one whose reply was lost, before one goes through. */
  failures: 0,
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string, payload: { attempt?: unknown }) => {
    if (type === "popup.transferTargets") {
      if (background.offersPasswordsCodeSetup) {
        const target: TransferTarget = {
          vault: {
            id: "apple",
            kind: "apple",
            label: "Passwords",
            status: "ready",
          },
          existing: null,
          canMove: true,
          canImportTotp: true,
          omittedFields: ["totp"],
        }
        return { targets: [target], sourceEditable: true }
      }
      const target: TransferTarget = {
        vault: WORK,
        existing: { loginId: "work-login", editable: true },
        onExisting: "choose",
        keepsFolders: true,
        canMove: true,
        omittedFields: [],
      }
      return { targets: [target], sourceEditable: true }
    }
    if (type === "popup.transferNoteTargets")
      return { targets: [{ vault: WORK, canMove: true }], sourceEditable: true }
    if (type === "popup.transferLogin" || type === "popup.transferNote") {
      background.transfers.push(type)
      background.attempts.push(payload.attempt)
      background.lastTransfer = payload
      if (background.failures > 0) {
        background.failures--
        throw new RequestError("Failed to fetch", "network")
      }
      return background.transferResult
    }
    return null
  },
}))

/** Submits the transfer form twice before the view renders again, as a fast double press can. */
async function submitTwice(submitName: string) {
  const submit = await screen.findByRole("button", { name: submitName })
  const form = submit.closest("form")
  if (!form) throw new Error("The submit button is outside the form")
  await act(async () => {
    fireEvent.submit(form)
    fireEvent.submit(form)
  })
}

beforeEach(() => {
  background.transfers = []
  background.attempts = []
  background.offersPasswordsCodeSetup = false
  background.lastTransfer = null
  background.failures = 0
  // Site icons come from the browser's favicon cache, which a test does not have.
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("transfer views", () => {
  it("names the remove-original switch by its title and describes it by its hint", async () => {
    render(
      <TransferNoteView
        vault={PERSONAL}
        note={{ id: "note", name: "Door code" }}
        onBack={() => {}}
        onMoved={() => {}}
      />,
    )

    const option = await screen.findByRole("switch", {
      name: t("popup.transfer.moveLabel"),
    })
    const hint = document.getElementById(
      option.getAttribute("aria-describedby") ?? "",
    )
    expect(hint?.textContent).toBe(t("popup.transfer.moveNoteHint"))
  })

  it("updates the target's login once from a fast double press and goes back to the login", async () => {
    background.transferResult = { outcome: "updated", moved: false }
    const onBack = vi.fn()
    const onMoved = vi.fn()
    render(
      <Toaster>
        <TransferView
          vault={PERSONAL}
          login={{
            id: "login",
            title: "example.com",
            username: "alice",
            host: "example.com",
          }}
          onBack={onBack}
          onMoved={onMoved}
        />
      </Toaster>,
    )

    await submitTwice("Update in Work")

    expect(await screen.findByText("Updated in Work.")).toBeTruthy()
    expect(background.transfers).toEqual(["popup.transferLogin"])
    expect(onBack).toHaveBeenCalledOnce()
    expect(onMoved).not.toHaveBeenCalled()
  })

  it("says the original stays when the target took the login but the original was not trashed", async () => {
    background.transferResult = {
      outcome: "created",
      moved: false,
      originalKept: true,
    }
    const onBack = vi.fn()
    const onMoved = vi.fn()
    render(
      <Toaster>
        <TransferView
          vault={PERSONAL}
          login={{
            id: "login",
            title: "example.com",
            username: "alice",
            host: "example.com",
          }}
          onBack={onBack}
          onMoved={onMoved}
        />
      </Toaster>,
    )

    await submitTwice("Update in Work")

    expect(
      await screen.findByText("Copied to Work; the original wasn't deleted."),
    ).toBeTruthy()
    expect(onBack).toHaveBeenCalledOnce()
    expect(onMoved).not.toHaveBeenCalled()
  })

  it("copies instead of moving when code setup is handed to Passwords", async () => {
    background.offersPasswordsCodeSetup = true
    background.transferResult = {
      outcome: "created",
      moved: false,
      totpSetupRequested: true,
    }
    const onBack = vi.fn()
    const onMoved = vi.fn()
    render(
      <Toaster>
        <TransferView
          vault={PERSONAL}
          login={{ id: "login", title: "Example portal", username: "alice" }}
          onBack={onBack}
          onMoved={onMoved}
        />
      </Toaster>,
    )

    const codeSetup = await screen.findByText(
      t("popup.transfer.importTotpLabel"),
    )
    const moveName = t("popup.transfer.moveLabel")
    expect(screen.queryByRole("switch", { name: moveName })).toBeNull()
    fireEvent.click(codeSetup)
    fireEvent.click(await screen.findByText(moveName))
    expect(
      screen.getByRole("button", { name: "Move to Passwords" }),
    ).toBeTruthy()
    fireEvent.click(codeSetup)
    fireEvent.click(screen.getByRole("button", { name: "Copy to Passwords" }))

    expect(
      await screen.findByText(t("popup.transfer.codeSetupRequested")),
    ).toBeTruthy()
    expect(background.lastTransfer).toMatchObject({
      move: false,
      importTotp: true,
    })
    expect(onBack).toHaveBeenCalledOnce()
    expect(onMoved).not.toHaveBeenCalled()
  })

  it("leaves a moved note for the list, as it is gone from its vault", async () => {
    background.transferResult = { moved: true }
    const onBack = vi.fn()
    const onMoved = vi.fn()
    render(
      <Toaster>
        <TransferNoteView
          vault={PERSONAL}
          note={{ id: "note", name: "Door code" }}
          onBack={onBack}
          onMoved={onMoved}
        />
      </Toaster>,
    )

    await submitTwice("Copy to Work")

    expect(await screen.findByText("Moved to Work.")).toBeTruthy()
    await waitFor(() => expect(onMoved).toHaveBeenCalledOnce())
    expect(background.transfers).toEqual(["popup.transferNote"])
    expect(onBack).not.toHaveBeenCalled()
  })

  it("names a retry of a failed transfer as the same attempt, so the target stores one copy", async () => {
    background.transferResult = { moved: false }
    background.failures = 1
    const onBack = vi.fn()
    render(
      <Toaster>
        <TransferNoteView
          vault={PERSONAL}
          note={{ id: "note", name: "Door code" }}
          onBack={onBack}
          onMoved={() => {}}
        />
      </Toaster>,
    )
    const submit = await screen.findByRole("button", { name: "Copy to Work" })

    fireEvent.click(submit)
    await waitFor(() => expect(background.attempts).toHaveLength(1))
    await waitFor(() => expect(submit.getAttribute("aria-busy")).toBeNull())
    fireEvent.click(submit)

    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
    const [first, retry] = background.attempts
    expect(first).toEqual(expect.any(String))
    expect(retry).toBe(first)
  })

  it("names a login transfer's attempt, the same for each try", async () => {
    background.transferResult = { outcome: "updated", moved: false }
    background.failures = 1
    const onBack = vi.fn()
    render(
      <Toaster>
        <TransferView
          vault={PERSONAL}
          login={{
            id: "login",
            title: "example.com",
            username: "alice",
            host: "example.com",
          }}
          onBack={onBack}
          onMoved={() => {}}
        />
      </Toaster>,
    )
    const submit = await screen.findByRole("button", { name: "Update in Work" })

    fireEvent.click(submit)
    await waitFor(() => expect(background.attempts).toHaveLength(1))
    await waitFor(() => expect(submit.getAttribute("aria-busy")).toBeNull())
    fireEvent.click(submit)

    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
    const [first, retry] = background.attempts
    expect(first).toEqual(expect.any(String))
    expect(retry).toBe(first)
  })
})
