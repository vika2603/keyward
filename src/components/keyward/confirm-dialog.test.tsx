// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CONFIRM_GUARD_MS, ConfirmDialog } from "./confirm-dialog"

let now = 0
beforeEach(() => {
  now = 1000
  vi.spyOn(performance, "now").mockImplementation(() => now)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** A button that asks before it deletes, as the views use the dialog. */
function DeleteThing({
  onConfirm,
  onClose = () => {},
}: {
  onConfirm: () => void
  onClose?: () => void
}) {
  const [asking, setAsking] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setAsking(true)}>
        Delete thing
      </button>
      <ConfirmDialog
        open={asking}
        title="Delete thing?"
        description="This can't be undone."
        confirmLabel="Delete"
        onClose={() => {
          onClose()
          setAsking(false)
        }}
        onConfirm={onConfirm}
      />
    </>
  )
}

/** Opens the dialog from its trigger, as a click does, and waits for the focus to move in. */
async function openFrom(trigger: HTMLElement) {
  trigger.focus()
  fireEvent.click(trigger, { detail: 1 })
  const dialog = await screen.findByRole("alertdialog")
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Cancel" }),
    ),
  )
  return dialog
}

const confirmButton = () => screen.getByRole("button", { name: "Delete" })

describe("confirm dialog", () => {
  it("starts on Cancel, and Escape cancels and gives the focus back", async () => {
    const onConfirm = vi.fn()
    render(<DeleteThing onConfirm={onConfirm} />)
    const trigger = screen.getByRole("button", { name: "Delete thing" })
    await openFrom(trigger)

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    })

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it("ignores a click on confirm that comes as soon as a double click's second one", async () => {
    const onClose = vi.fn()
    render(<DeleteThing onConfirm={() => {}} onClose={onClose} />)
    await openFrom(screen.getByRole("button", { name: "Delete thing" }))

    now += CONFIRM_GUARD_MS - 1
    fireEvent.click(confirmButton(), { detail: 1 })

    expect(onClose).not.toHaveBeenCalled()
  })

  it("runs a confirmed action once, after the focus is back on the button that asked", async () => {
    const trigger = () => screen.getByRole("button", { name: "Delete thing" })
    const focusedWhenRun: (Element | null)[] = []
    const onConfirm = vi.fn(() => {
      focusedWhenRun.push(document.activeElement)
    })
    render(<DeleteThing onConfirm={onConfirm} />)
    await openFrom(trigger())

    now += CONFIRM_GUARD_MS
    fireEvent.click(confirmButton(), { detail: 1 })
    fireEvent.click(confirmButton(), { detail: 2 })

    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(focusedWhenRun).toEqual([trigger()])
  })

  it("confirms at once from the keyboard once the focus is on the confirm button", async () => {
    const onConfirm = vi.fn()
    render(<DeleteThing onConfirm={onConfirm} />)
    await openFrom(screen.getByRole("button", { name: "Delete thing" }))

    confirmButton().focus()
    fireEvent.click(confirmButton(), { detail: 0 })

    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1))
  })

  it("stays open when the page around it is clicked", async () => {
    const onClose = vi.fn()
    render(<DeleteThing onConfirm={() => {}} onClose={onClose} />)
    await openFrom(screen.getByRole("button", { name: "Delete thing" }))

    now += CONFIRM_GUARD_MS
    const backdrop = document.querySelector<HTMLElement>(
      '[data-slot="alert-dialog-overlay"]',
    )
    if (!backdrop) throw new Error("No backdrop")
    fireEvent.pointerDown(backdrop)
    fireEvent.mouseDown(backdrop)
    fireEvent.click(backdrop, { detail: 1 })

    expect(onClose).not.toHaveBeenCalled()
  })
})
