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
  transferResult: {} as unknown,
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => {
    if (type === "popup.transferTargets") {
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
})
