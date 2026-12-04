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
import type { VaultInfo } from "@/lib/providers/types"
import { ArchivedRow, LoginRow, TrashedRow } from "./item-rows"

/** What the row asks the background, and how the test answers. */
const background = vi.hoisted(() => ({
  requests: [] as string[],
  answer: (): Promise<unknown> => Promise.resolve(null),
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => {
    background.requests.push(type)
    return background.answer()
  },
}))

/** Holds the next answers until `finish` is called. */
function holdAnswers() {
  let finish = () => {}
  const held = new Promise<null>((resolve) => {
    finish = () => resolve(null)
  })
  background.answer = () => held
  return { finish: () => act(async () => finish()) }
}

/** A trashed row drawn after the rows rendered before it, with queries for its own buttons. */
function renderTrashedRow(name: string, onChanged: () => void = () => {}) {
  const { container } = render(
    <TrashedRow
      vault={PERSONAL}
      item={{ id: name, kind: "login", name, editable: true }}
      density="standard"
      onOpen={() => {}}
      onChanged={onChanged}
    />,
  )
  const row = within(container)
  return {
    open: row.getByTitle("View details"),
    restore: () => row.getByRole("button", { name: "Restore" }),
    purge: row.getByRole("button", { name: "Delete permanently" }),
  }
}

const PERSONAL: VaultInfo = {
  id: "bw",
  kind: "bitwarden",
  label: "Personal",
  status: "ready",
}

beforeEach(() => {
  background.requests = []
  background.answer = () => Promise.resolve(null)
  // Site icons come from the browser's favicon cache, which a test does not have.
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("popup list rows", () => {
  it("tells a screen reader that a row's copy went through", async () => {
    render(
      <>
        <LoginRow
          vault={PERSONAL}
          login={{ id: "login", username: "alice", title: "Example" }}
          density="standard"
          onOpen={() => {}}
        />
        <Announcer />
      </>,
    )

    fireEvent.click(
      screen.getByRole("button", { name: "Copy username for Example" }),
    )

    const announced = await screen.findByText("Copied")
    expect(announced.closest("[aria-live=polite]")).not.toBeNull()
  })

  it("names each row's copy buttons after its login and keeps the short tooltip", () => {
    for (const title of ["Bank", "Example Mail"])
      render(
        <LoginRow
          vault={PERSONAL}
          login={{ id: title, username: "dave", title }}
          density="standard"
          onOpen={() => {}}
        />,
      )

    const bankPassword = screen.getByRole("button", {
      name: "Copy password for Bank",
    })
    const mailPassword = screen.getByRole("button", {
      name: "Copy password for Example Mail",
    })
    expect(bankPassword.title).toBe("Copy password")
    expect(mailPassword.title).toBe("Copy password")
    expect(
      screen.getByRole("button", { name: "Copy username for Example Mail" })
        .title,
    ).toBe("Copy username")
  })

  it("deletes a trashed item for good only on a second click, which Escape takes back", async () => {
    const onChanged = vi.fn()
    render(
      <TrashedRow
        vault={PERSONAL}
        item={{ id: "old", kind: "login", name: "Old login", editable: true }}
        density="standard"
        onOpen={() => {}}
        onChanged={onChanged}
      />,
    )
    const purge = screen.getByRole("button", { name: "Delete permanently" })

    fireEvent.click(purge)
    expect(purge.textContent).toBe("Delete permanently?")
    fireEvent.keyDown(purge, { key: "Escape" })
    expect(purge.textContent).toBe("")
    expect(background.requests).toEqual([])

    fireEvent.click(purge)
    fireEvent.click(purge)
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(background.requests).toEqual(["popup.purgeItem"])
  })

  it("unarchives an item once when Unarchive is pressed twice in quick succession", async () => {
    const onChanged = vi.fn()
    render(
      <ArchivedRow
        vault={PERSONAL}
        item={{ id: "old", kind: "login", name: "Old login", editable: true }}
        density="standard"
        onOpen={() => {}}
        onChanged={onChanged}
      />,
    )
    const unarchive = screen.getByRole("button", { name: "Unarchive" })

    // Both presses land before the row renders again, as a fast double press can.
    act(() => {
      unarchive.click()
      unarchive.click()
    })

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(background.requests).toEqual(["popup.unarchiveItem"])
  })

  it("keeps the focus on a trashed row's Restore while it runs, then hands it to the next row", async () => {
    const { finish } = holdAnswers()
    const onChanged = vi.fn()
    const first = renderTrashedRow("Old login", onChanged)
    const second = renderTrashedRow("Older login")
    const restore = first.restore()

    restore.focus()
    fireEvent.click(restore)

    await waitFor(() => expect(restore.getAttribute("aria-busy")).toBe("true"))
    // A browser drops the focus of a button that turns disabled, which the test DOM does not.
    expect(restore.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(restore)
    await finish()
    expect(onChanged).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(second.open)
  })

  it("hands the focus to the row before once the last trashed row is deleted for good", async () => {
    const { finish } = holdAnswers()
    const first = renderTrashedRow("Old login")
    const last = renderTrashedRow("Older login")

    last.purge.focus()
    fireEvent.click(last.purge)
    fireEvent.click(last.purge)

    await waitFor(() =>
      expect(last.purge.getAttribute("aria-busy")).toBe("true"),
    )
    expect(last.purge.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(last.purge)
    await finish()
    expect(document.activeElement).toBe(first.open)
  })
})
