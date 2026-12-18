// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Announcer } from "@/components/keyward/announcer"
import {
  ArchiveActions,
  CopyButton,
  FavoriteButton,
  TrashActions,
} from "./detail-parts"
import { ItemActionsMenu } from "./item-actions-menu"

/** Holds the background's answers until `release` is called. */
const background = vi.hoisted(() => ({
  release: () => {},
  answer: (): Promise<unknown> => Promise.resolve(null),
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: () => background.answer(),
}))

beforeEach(() => {
  const released = new Promise<void>((resolve) => {
    background.release = resolve
  })
  background.answer = async () => {
    await released
    return null
  }
})
afterEach(cleanup)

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

    fireEvent.click(screen.getByRole("button", { name: "Copy password" }))

    const region = screen.getByRole("status")
    await within(region).findByText("Copied")
    expect(screen.getByRole("button", { name: "Copy password" })).toBeTruthy()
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
    const remove = screen.getByRole("button", { name: "More actions" })
    remove.focus()
    fireEvent.click(remove)
    const action = await screen.findByRole("menuitem", {
      name: "Move to trash",
    })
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
    const purge = screen.getByRole("button", { name: "Delete permanently" })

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
    render(
      <TrashActions
        vaultId="bw"
        itemId="old"
        name="Old login"
        editable
        onDone={() => {}}
      />,
    )
    const purge = screen.getByRole("button", { name: "Delete permanently" })

    await pressAndExpectBusy(screen.getByRole("button", { name: "Restore" }))

    expect(purge.getAttribute("aria-busy")).toBeNull()
    background.release()
  })

  it("keeps the focus on a running Unarchive", async () => {
    render(
      <ArchiveActions
        vaultId="bw"
        itemId="old"
        name="Old login"
        editable
        onDone={() => {}}
      />,
    )

    await pressAndExpectBusy(screen.getByRole("button", { name: "Unarchive" }))
    background.release()
  })

  it("keeps the focus on the favorite star while the vault takes the change", async () => {
    render(
      <FavoriteButton
        vaultId="bw"
        itemId="login"
        favorite={false}
        onChange={() => {}}
      />,
    )

    await pressAndExpectBusy(
      screen.getByRole("button", { name: "Add to favorites" }),
    )
    background.release()
  })
})
