// @vitest-environment happy-dom

import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import type {
  TransferLoginResult,
  TransferNoteResult,
  TransferTarget,
} from "@/background/api"
import {
  findButton,
  getButton,
  renderWithToasts,
} from "@/components/keyward/test-support"
import { t } from "@/lib/i18n"
import { RequestError } from "@/lib/messaging"
import { passwordsAccount } from "@/lib/providers/test-support"
import type { VaultInfo } from "@/lib/providers/types"
import { background, PERSONAL, requested } from "./test-support"
import { TransferNoteView, TransferView } from "./transfer-view"

const WORK: VaultInfo = { ...PERSONAL, id: "bitwarden:work", label: "Work" }
const existingLogin: TransferTarget = {
  vault: WORK,
  existing: { loginId: "work-login", editable: true },
  onExisting: "choose",
  keepsFolders: true,
  canMove: true,
  omittedFields: [],
}
const passwords: TransferTarget = {
  vault: passwordsAccount(),
  existing: null,
  canMove: true,
  canImportTotp: true,
  omittedFields: ["totp"],
}

/** Submits the transfer form twice before the view renders again, as a fast double press can. */
async function submitTwice(submitName: string) {
  const submit = await findButton(submitName)
  const form = submit.closest("form")
  if (!form) throw new Error("The submit button is outside the form")
  await act(async () => {
    fireEvent.submit(form)
    fireEvent.submit(form)
  })
}

async function renderTransfer(
  kind: "login" | "note",
  result: TransferLoginResult | TransferNoteResult,
  target = existingLogin,
) {
  const transfer = vi.fn(() => result)
  background.answer = (type) => {
    if (type === "popup.transferTargets")
      return { targets: [target], sourceEditable: true }
    if (type === "popup.transferNoteTargets")
      return { targets: [{ vault: WORK, canMove: true }], sourceEditable: true }
    if (type === "popup.transferLogin" || type === "popup.transferNote")
      return transfer()
    return null
  }
  const onBack = vi.fn()
  const onMoved = vi.fn()
  const props = { vault: PERSONAL, onBack, onMoved }
  await act(async () => {
    renderWithToasts(
      kind === "note" ? (
        <TransferNoteView {...props} note={{ id: "note", name: "Door code" }} />
      ) : (
        <TransferView
          {...props}
          login={{
            id: "login",
            title: "example.com",
            username: "alice",
            host: "example.com",
          }}
        />
      ),
    )
  })
  return { onBack, onMoved, transfer }
}

describe("transfer views", () => {
  it.each([
    [{ outcome: "updated", moved: false }, "Updated in Work."],
    [
      { outcome: "unconfirmed", moved: false, totpSetupRequested: true },
      t("error.apple.saveUnconfirmed"),
    ],
    [
      { outcome: "created", moved: false, originalKept: true },
      "Copied to Work; the original wasn't deleted.",
    ],
  ] as const)(
    "reports %s after a double submit without leaving the original login",
    async (result, message) => {
      const { onBack, onMoved } = await renderTransfer("login", result)
      await submitTwice("Update in Work")
      await screen.findByText(message)
      expect(requested("popup.transferLogin")).toMatchObject([
        [
          "popup.transferLogin",
          {
            sourceVaultId: PERSONAL.id,
            targetVaultId: WORK.id,
            loginId: "login",
            conflict: "update",
            move: false,
            folderId: null,
          },
        ],
      ])
      expect(onBack).toHaveBeenCalledOnce()
      expect(onMoved).not.toHaveBeenCalled()
    },
  )

  it("copies instead of moving when code setup is handed to Passwords", async () => {
    const { onBack, onMoved } = await renderTransfer(
      "login",
      {
        outcome: "created",
        moved: false,
        totpSetupRequested: true,
      },
      passwords,
    )
    const codeSetup = await screen.findByText(
      t("popup.transfer.importTotpLabel"),
    )
    const choice = screen.getByRole("switch", {
      name: t("popup.transfer.importTotpLabel"),
    })
    expect(choice.getAttribute("aria-checked")).toBe("true")
    const moveName = t("popup.transfer.moveLabel")
    expect(screen.queryByRole("switch", { name: moveName })).toBeNull()
    fireEvent.click(codeSetup)
    expect(choice.getAttribute("aria-checked")).toBe("false")
    fireEvent.click(await screen.findByText(moveName))
    expect(getButton("Move to Passwords")).toBeTruthy()
    fireEvent.click(codeSetup)
    fireEvent.click(getButton("Copy to Passwords"))

    expect(
      await screen.findByText(t("popup.transfer.codeSetupRequested")),
    ).toBeTruthy()
    expect(requested("popup.transferLogin")[0]?.[1]).toMatchObject({
      move: false,
      importTotp: true,
    })
    expect(onBack).toHaveBeenCalledOnce()
    expect(onMoved).not.toHaveBeenCalled()
  })

  it("leaves a moved note for the list, as it is gone from its vault", async () => {
    const { onBack, onMoved } = await renderTransfer("note", { moved: true })
    const option = await screen.findByRole("switch", {
      name: t("popup.transfer.moveLabel"),
      description: t("popup.transfer.moveNoteHint"),
    })
    fireEvent.click(screen.getByText(t("popup.transfer.moveLabel")))
    expect(option.getAttribute("aria-checked")).toBe("true")
    await submitTwice("Move to Work")
    await screen.findByText("Moved to Work.")
    expect(requested("popup.transferNote")).toMatchObject([
      [
        "popup.transferNote",
        { move: true, noteId: "note", targetVaultId: WORK.id },
      ],
    ])
    expect(onMoved).toHaveBeenCalledOnce()
    expect(onBack).not.toHaveBeenCalled()
  })

  it.each([
    ["note", "Copy to Work", { moved: false }],
    ["login", "Update in Work", { outcome: "updated", moved: false }],
  ] as const)(
    "reuses the %s transfer attempt when retrying a failed request",
    async (kind, name, result) => {
      const { onBack, transfer } = await renderTransfer(kind, result)
      transfer.mockImplementationOnce(() => {
        throw new RequestError("Failed to fetch", "network")
      })
      const submit = await findButton(name)
      fireEvent.click(submit)
      await waitFor(() => expect(transfer).toHaveBeenCalledOnce())
      await waitFor(() => expect(submit.getAttribute("aria-busy")).toBeNull())
      fireEvent.click(submit)
      await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
      const calls = requested(
        kind === "login" ? "popup.transferLogin" : "popup.transferNote",
      )
      expect(calls[0]?.[1]).toMatchObject({ attempt: expect.any(String) })
      expect(calls).toHaveLength(2)
      expect(calls[1]).toEqual(calls[0])
    },
  )
})
