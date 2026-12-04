// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Announcer } from "@/components/keyward/announcer"
import { CopyButton, DeleteButton } from "./detail-parts"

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
})
