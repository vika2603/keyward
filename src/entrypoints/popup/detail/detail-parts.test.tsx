// @vitest-environment happy-dom

import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { Announcer } from "@/components/keyward/announcer"
import {
  findMenuItem,
  getButton,
  render,
} from "@/components/keyward/test-support"
import { holdAnswers } from "../test-support"
import {
  ArchiveActions,
  CopyButton,
  FavoriteButton,
  TrashActions,
} from "./detail-parts"
import { ItemActionsMenu } from "./item-actions-menu"

/** Presses `button` from the keyboard and checks that it keeps the focus, marked busy. */
async function pressAndExpectBusy(button: HTMLElement) {
  button.focus()
  fireEvent.click(button)
  await waitFor(() => expect(button.getAttribute("aria-busy")).toBe("true"))
  expect(button.hasAttribute("disabled")).toBe(false)
  expect(document.activeElement).toBe(button)
}

describe("details view parts", () => {
  it("tells a screen reader once that a copy went through", async () => {
    render(
      <>
        <CopyButton label="Copy password" copy={async () => true} />
        <Announcer />
      </>,
    )

    fireEvent.click(getButton("Copy password"))

    const region = screen.getByRole("status")
    await within(region).findByText("Copied")
    expect(getButton("Copy password")).toBeTruthy()
  })

  it("moves an item to the trash only once the dialog is confirmed, and once for a repeated confirmation", async () => {
    let finish = (_deleted: boolean) => {}
    const onDelete = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve
        }),
    )
    render(
      <ItemActionsMenu
        name="GitHub"
        vaultId="bw"
        itemId="one"
        onDone={() => {}}
        onDelete={onDelete}
      />,
    )
    const remove = getButton("More actions")
    remove.focus()
    fireEvent.click(remove)
    const action = await findMenuItem("Move to trash")
    fireEvent.click(action, { detail: 1 })
    fireEvent.click(action, { detail: 2 })
    const dialog = await screen.findByRole("alertdialog", {
      name: "Move GitHub to the trash?",
    })
    expect(
      within(dialog).getByText("You can restore it from the trash."),
    ).toBeTruthy()
    expect(onDelete).not.toHaveBeenCalled()

    const confirm = within(dialog).getByRole("button", {
      name: "Move to trash",
    })
    confirm.focus()
    fireEvent.click(confirm)
    fireEvent.click(confirm)

    await waitFor(() => expect(onDelete).toHaveBeenCalledOnce())
    expect(document.activeElement).toBe(remove)
    expect(remove.getAttribute("aria-busy")).toBe("true")
    await act(async () => finish(true))
  })

  it("asks in a dialog before it deletes a trashed item for good", async () => {
    render(
      <TrashActions
        vaultId="bw"
        itemId="old"
        name="Old login"
        editable
        onDone={() => {}}
      />,
    )
    const purge = getButton("Delete permanently")

    purge.focus()
    fireEvent.click(purge, { detail: 1 })
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete Old login permanently?",
    })
    expect(purge.getAttribute("aria-busy")).toBeNull()

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete permanently" }),
    )

    await waitFor(() => expect(purge.getAttribute("aria-busy")).toBe("true"))
    expect(document.activeElement).toBe(purge)
  })

  it("keeps the focus on a running Restore and leaves Delete permanently idle", async () => {
    const release = holdAnswers()
    render(
      <TrashActions
        vaultId="bw"
        itemId="old"
        name="Old login"
        editable
        onDone={() => {}}
      />,
    )
    const purge = getButton("Delete permanently")

    await pressAndExpectBusy(getButton("Restore"))

    expect(purge.getAttribute("aria-busy")).toBeNull()
    release()
  })

  it("keeps the focus on a running Unarchive", async () => {
    const release = holdAnswers()
    render(
      <ArchiveActions
        vaultId="bw"
        itemId="old"
        name="Old login"
        editable
        onDone={() => {}}
      />,
    )

    await pressAndExpectBusy(getButton("Unarchive"))
    release()
  })

  it("keeps the focus on the favorite star while the vault takes the change", async () => {
    const release = holdAnswers()
    render(
      <FavoriteButton
        vaultId="bw"
        itemId="login"
        favorite={false}
        onChange={() => {}}
      />,
    )

    await pressAndExpectBusy(getButton("Add to favorites"))
    release()
  })
})
