// @vitest-environment happy-dom

import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { Announcer } from "@/components/keyward/announcer"
import { getButton, render } from "@/components/keyward/test-support"
import { SiteHeadingHost } from "../navigation-context"
import { background, holdAnswers, PERSONAL } from "../test-support"
import { ArchivedRow, LoginRow, TrashedRow } from "./item-rows"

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

describe("popup list rows", () => {
  it("omits the heading host on site rows but keeps different hosts and item titles", () => {
    const item = (host: string, title: string) => (
      <SiteHeadingHost value="example.test">
        <LoginRow
          vault={PERSONAL}
          login={{ id: "item", username: "alex", host, title }}
          density="standard"
          onOpen={() => {}}
        />
      </SiteHeadingHost>
    )
    const { rerender } = render(item("example.test", "Example.test"))
    expect(getButton("alex")).toBeTruthy()
    rerender(item("example.test", "Dashboard"))
    expect(getButton("alex Dashboard")).toBeTruthy()
    rerender(item("id.example.test", "Dashboard"))
    expect(getButton("alex id.example.test · Dashboard")).toBeTruthy()
  })

  it("keeps the last-used badge accessible and the site avatar decorative", () => {
    render(
      <LoginRow
        vault={{ ...PERSONAL, kind: "apple", id: "apple" }}
        login={{
          id: "login",
          username: "alice",
          title: "Example",
          host: "example.com",
          lastUsed: true,
        }}
        density="standard"
        onOpen={() => {}}
      />,
    )

    const row = getButton("alice Last used example.com · Example")
    expect(screen.getByRole("img", { name: "Last used" })).toBeTruthy()
    expect(within(row).getByText("E").getAttribute("aria-hidden")).toBe("true")
  })

  it("distinguishes copy actions by login and announces success", async () => {
    render(<Announcer />)
    for (const title of ["Bank", "Example Mail"])
      render(
        <LoginRow
          vault={PERSONAL}
          login={{ id: title, username: "dave", title, hasCode: true }}
          density="standard"
          onOpen={() => {}}
        />,
      )

    const bankPassword = getButton("Copy password for Bank")
    const mailPassword = getButton("Copy password for Example Mail")
    expect(getButton("Copy verification code for Bank").title).toBe(
      "Copy verification code",
    )
    expect(bankPassword.title).toBe("Copy password")
    expect(mailPassword.title).toBe("Copy password")
    const copy = getButton("Copy username for Example Mail")
    expect(copy.title).toBe("Copy username")
    fireEvent.click(copy)
    const announced = await screen.findByText("Copied")
    expect(announced.closest("[aria-live=polite]")).not.toBeNull()
  })

  it("asks in a dialog before it deletes a trashed item for good, and Escape takes it back", async () => {
    render(trashedRow("old", "Old login"))
    const purge = getButton("Delete Old login permanently")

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
    const purge = getButton("Delete Alpha permanently")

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
    expect(background.requests).toEqual([
      ["popup.purgeItem", { vaultId: "bw", itemId: "a" }],
    ])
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
    const restore = getButton("Restore Alpha")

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
    const restore = getButton("Restore Alpha")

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
    const unarchive = getButton("Unarchive Old login")

    // Both presses land before the row renders again, as a fast double press can.
    act(() => {
      unarchive.click()
      unarchive.click()
    })

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(background.requests).toEqual([
      ["popup.unarchiveItem", { vaultId: "bw", itemId: "old" }],
    ])
  })
})
