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
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Announcer } from "@/components/keyward/announcer"
import {
  CopyButton,
  DeleteButton,
  FavoriteButton,
  TrashActions,
} from "./detail-parts"

/** Background answers, held until the test finishes them. */
const background = vi.hoisted(() => ({
  finish: () => {},
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: () =>
    new Promise((resolve) => {
      background.finish = () => resolve(null)
    }),
}))

const finishRequest = () => act(async () => background.finish())

function Star() {
  const [favorite, setFavorite] = useState(false)
  return (
    <FavoriteButton
      vaultId="bw"
      itemId="item"
      favorite={favorite}
      onChange={setFavorite}
    />
  )
}

afterEach(cleanup)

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

  it("keeps the focus on the star while its change is sent", async () => {
    render(<Star />)
    const star = screen.getByRole("button", { name: "Add to favorites" })

    star.focus()
    fireEvent.click(star)

    await waitFor(() => expect(star.getAttribute("aria-busy")).toBe("true"))
    expect(star.getAttribute("aria-pressed")).toBe("true")
    // A browser drops the focus of a button that turns disabled, which the test DOM does not.
    expect(star.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(star)
    await finishRequest()
    expect(document.activeElement).toBe(star)
  })

  it("shows a restore running on Restore, which keeps the focus while Delete permanently waits", async () => {
    render(
      <TrashActions
        vaultId="bw"
        itemId="item"
        name="Old login"
        editable
        onDone={() => {}}
      />,
    )
    const restore = screen.getByRole("button", { name: "Restore" })
    const purge = screen.getByRole("button", { name: "Delete permanently" })

    restore.focus()
    fireEvent.click(restore)

    await waitFor(() => expect(restore.getAttribute("aria-busy")).toBe("true"))
    expect(restore.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(restore)
    expect(purge.getAttribute("aria-busy")).toBeNull()
    expect(purge).toHaveProperty("disabled", true)
    await finishRequest()
  })
})
