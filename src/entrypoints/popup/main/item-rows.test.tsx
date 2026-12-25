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
  it("shows the last fill on the account in the site list", () => {
    render(
      <LoginRow
        vault={PERSONAL}
        login={{
          id: "entry",
          username: "alice",
          title: "Example",
          lastUsed: true,
        }}
        density="standard"
        onOpen={() => {}}
      />,
    )
    expect(screen.getByRole("img", { name: "Last used" })).toBeTruthy()
  })

  it("shows a site avatar in the site-ordered row layout", () => {
    render(
      <LoginRow
        vault={{ ...PERSONAL, kind: "apple", id: "apple" }}
        login={{
          id: "login",
          username: "alice",
          title: "Example",
          host: "example.com",
        }}
        density="standard"
        onOpen={() => {}}
      />,
    )

    const row = screen.getByRole("button", {
      name: "alice example.com · Example",
    })
    expect(within(row).getByText("E").getAttribute("aria-hidden")).toBe("true")
  })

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
          login={{ id: title, username: "dave", title, hasCode: true }}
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
    expect(
      screen.getByRole("button", { name: "Copy verification code for Bank" })
        .title,
    ).toBe("Copy verification code")
    expect(bankPassword.title).toBe("Copy password")
    expect(mailPassword.title).toBe("Copy password")
    expect(
      screen.getByRole("button", { name: "Copy username for Example Mail" })
        .title,
    ).toBe("Copy username")
  })

  it("asks in a dialog before it deletes a trashed item for good, and Escape takes it back", async () => {
    render(trashedRow("old", "Old login"))
    const purge = screen.getByRole("button", {
      name: "Delete Old login permanently",
    })

    purge.focus()
    fireEvent.click(purge, { detail: 1 })
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete Old login permanently?",
    })
    expect(within(dialog).getByText("This can't be undone.")).toBeTruthy()
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(dialog).getByRole("button", { name: "Cancel" }),
      ),
    )
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    })

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(purge))
    expect(background.requests).toEqual([])
  })

  it("deletes a trashed item for good once confirmed, and moves the focus to the next row", async () => {
    const onChanged = vi.fn()
    render(
      <>
        {trashedRow("a", "Alpha", onChanged)}
        {trashedRow("b", "Beta")}
      </>,
    )
    const purge = screen.getByRole("button", {
      name: "Delete Alpha permanently",
    })

    purge.focus()
    fireEvent.click(purge, { detail: 1 })
    const dialog = await screen.findByRole("alertdialog")
    const confirm = within(dialog).getByRole("button", {
      name: "Delete permanently",
    })
    confirm.focus()
    fireEvent.click(confirm)
    fireEvent.click(confirm)

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(background.requests).toEqual(["popup.purgeItem"])
    expect(document.activeElement).toBe(
      document.querySelector('[data-row="bw:b"]'),
    )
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
