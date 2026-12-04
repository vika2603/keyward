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
  DeleteButton,
  FavoriteButton,
  TrashActions,
} from "./detail-parts"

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

  it("deletes once when the confirming click is repeated before the delete ends", async () => {
    let finish = (_deleted: boolean) => {}
    const onDelete = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve
        }),
    )
    render(
      <DeleteButton hint="The login moves to the trash." onDelete={onDelete} />,
    )

    fireEvent.click(screen.getByRole("button", { name: "Delete" }))
    const confirm = screen.getByRole("button", { name: "Confirm delete" })
    // Both clicks land before the view draws the button busy.
    act(() => {
      confirm.click()
      confirm.click()
    })
    await act(async () => finish(true))
    expect(onDelete).toHaveBeenCalledOnce()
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
