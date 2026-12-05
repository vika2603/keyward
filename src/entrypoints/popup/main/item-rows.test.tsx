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
import { Announcer } from "@/components/keyward/announcer"
import type { VaultInfo } from "@/lib/providers/types"
import { ArchivedRow, LoginRow, TrashedRow } from "./item-rows"

/** What the row asks the background, and the answer it waits for. */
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

const PERSONAL: VaultInfo = {
  id: "bw",
  kind: "bitwarden",
  label: "Personal",
  status: "ready",
}

/** Holds the background's answers until the returned function is called. */
function holdAnswers(): () => void {
  let release = () => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  background.answer = async () => {
    await released
    return null
  }
  return release
}

function trashedRow(id: string, name: string, onChanged = () => {}) {
  return (
    <TrashedRow
      key={id}
      vault={PERSONAL}
      item={{ id, kind: "login", name, editable: true }}
      density="standard"
      onOpen={() => {}}
      onChanged={onChanged}
    />
  )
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
    const purge = screen.getByRole("button", {
      name: "Delete Old login permanently",
    })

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

  it("names an armed permanent delete by the question it shows, and says so", async () => {
    render(
      <>
        {trashedRow("old", "Old login")}
        <Announcer />
      </>,
    )
    const purge = screen.getByRole("button", {
      name: "Delete Old login permanently",
    })

    fireEvent.click(purge)

    expect(purge.textContent).toBe("Delete permanently?")
    expect(screen.getByRole("button", { name: "Delete permanently?" })).toBe(
      purge,
    )
    const announced = await screen.findByText("Delete permanently?", {
      selector: "[aria-live=polite] *",
    })
    expect(announced).toBeTruthy()
  })

  it("keeps the focus on a trashed row's Restore while it runs, then moves it to the next row", async () => {
    const release = holdAnswers()
    const onChanged = vi.fn()
    render(
      <>
        {trashedRow("a", "Alpha", onChanged)}
        {trashedRow("b", "Beta")}
      </>,
    )
    const restore = screen.getByRole("button", { name: "Restore Alpha" })

    restore.focus()
    fireEvent.click(restore)

    await waitFor(() => expect(restore.getAttribute("aria-busy")).toBe("true"))
    expect(restore.hasAttribute("disabled")).toBe(false)
    expect(document.activeElement).toBe(restore)

    release()
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(document.activeElement).toBe(
      document.querySelector('[data-row="bw:b"]'),
    )
  })

  it("moves the focus to the search box once the last row's item leaves the trash", async () => {
    const onChanged = vi.fn()
    render(
      <>
        <input type="search" aria-label="Search" />
        {trashedRow("a", "Alpha", onChanged)}
      </>,
    )
    const restore = screen.getByRole("button", { name: "Restore Alpha" })

    restore.focus()
    fireEvent.click(restore)

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(document.activeElement).toBe(
      screen.getByRole("searchbox", { name: "Search" }),
    )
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
    const unarchive = screen.getByRole("button", {
      name: "Unarchive Old login",
    })

    // Both presses land before the row renders again, as a fast double press can.
    act(() => {
      unarchive.click()
      unarchive.click()
    })

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(background.requests).toEqual(["popup.unarchiveItem"])
  })
})
