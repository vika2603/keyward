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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { VAULTS_CHANGED_KEY, type VaultView } from "@/background/api"
import { Announcer } from "@/components/keyward/announcer"
import { isRecord } from "@/lib/guards"
import { t } from "@/lib/i18n"
import { announceCodeChange } from "@/lib/popup-session"
import type { View } from "../views"
import { type ListPlace, newListPlace } from "./list-place"
import { MainView } from "./main-view"

/** How the test answers what the popup asks the background. */
const background = vi.hoisted(() => ({
  answer: (_type: string, _payload: unknown): unknown => null,
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string, payload: unknown) =>
    background.answer(type, payload),
}))

function vault(
  id: string,
  label: string,
  status: VaultView["status"],
  ...titles: string[]
): VaultView {
  return {
    id,
    kind: "bitwarden",
    label,
    status,
    logins: titles.map((title, index) => ({
      id: `login-${index}`,
      username: `user${index}@example.com`,
      title,
      host: "example.com",
    })),
  }
}

/** Answers the main view's requests with the page's vaults, which also list themselves whole. */
function answerWith(vaults: VaultView[]) {
  background.answer = (type) => {
    switch (type) {
      case "popup.state":
        return {
          page: { url: "https://example.com", host: "example.com" },
          vaults,
        }
      case "popup.allItems":
        return vaults.filter((each) => each.status === "ready")
      case "apple.checkSetup":
        return { reached: true }
      default:
        return null
    }
  }
}

/** The main view, and in place of an item's details a page whose Back returns to it. */
function Popup({ place }: { place: ListPlace }) {
  const [view, setView] = useState<View>({ name: "main" })
  const [query, setQuery] = useState("")
  if (view.name !== "main")
    return (
      <button type="button" onClick={() => setView({ name: "main" })}>
        Back
      </button>
    )
  return (
    <MainView
      density="standard"
      query={query}
      onQuery={setQuery}
      place={place}
      onNavigate={setView}
    />
  )
}

/** Makes frames long enough for a test to act while the view still counts them. */
function slowFrames() {
  const timers = new Map<number, ReturnType<typeof setTimeout>>()
  let lastFrame = 0
  vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(
    (callback) => {
      lastFrame += 1
      const timer = setTimeout(() => callback(performance.now()), 20)
      timers.set(lastFrame, timer)
      return lastFrame
    },
  )
  vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation((frame) =>
    clearTimeout(timers.get(frame)),
  )
}

const focusedRowKey = () =>
  document.activeElement instanceof HTMLElement
    ? (document.activeElement.dataset.row ?? null)
    : null

beforeEach(() => {
  fakeBrowser.reset()
  // happy-dom lays nothing out; the list draws its rows only for a scroll area with a size.
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600)
  // Site icons come from the browser's favicon cache, which a test does not have.
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function renderPendingLibrary() {
  const work = vault("bw", "Work", "ready", "Second")
  answerWith([
    { ...vault("apple", "Passwords", "ready", "First"), kind: "apple" },
    work,
  ])
  const answer = background.answer
  const pending = Promise.withResolvers<VaultView[]>()
  const library = vi.fn(() => pending.promise)
  background.answer = (type, payload) =>
    type === "popup.allItems" ? library() : answer(type, payload)
  render(<Popup place={newListPlace()} />)
  return { library, resolve: () => act(async () => pending.resolve([work])) }
}

describe("popup main view", () => {
  it("combines a local nickname match with Bitwarden results, then refreshes only the website search on a code change", async () => {
    const personal = vault("bw", "Personal", "ready", "Team vault")
    const apple: VaultView = {
      ...vault("apple", "Passwords", "ready"),
      kind: "apple",
      logins: [
        { id: "local", username: "sample", title: "Example", nickname: "Café" },
      ],
    }
    const remote = {
      ...apple,
      logins: [{ id: "remote", username: "remote", title: "remote.test" }],
    }
    answerWith([apple, personal])
    const answer = background.answer
    const searchRequests: unknown[] = []
    background.answer = (type, payload) => {
      if (type !== "popup.search" || !isRecord(payload))
        return answer(type, payload)
      searchRequests.push(payload)
      if (payload.scope === "apple") return [{ ...remote, logins: [] }]
      return [
        payload.query === "cafe" ? { ...apple, logins: [] } : remote,
        personal,
      ]
    }
    render(<Popup place={newListPlace()} />)
    await screen.findByRole("tab", { name: "This site" })
    const search = screen.getByRole("searchbox")
    fireEvent.change(search, { target: { value: "cafe" } })
    await waitFor(() => expect(searchRequests).toHaveLength(1))
    await screen.findByText("Café")
    expect(screen.getByText("Team vault")).toBeTruthy()
    fireEvent.change(search, { target: { value: "remote.test" } })
    await screen.findByText("remote.test")
    expect(screen.queryByText("Café")).toBeNull()
    await act(async () => announceCodeChange())
    await waitFor(() => expect(screen.queryByText("remote.test")).toBeNull())
    expect(screen.getByText("Team vault")).toBeTruthy()
    expect(searchRequests.at(-1)).toEqual({
      query: "remote.test",
      scope: "apple",
    })
  })

  it("offers a retry after a failed search without clearing the query", async () => {
    const personal = vault("bw", "Personal", "ready", "Router")
    answerWith([personal])
    const answer = background.answer
    let failed = false
    background.answer = (type, payload) => {
      if (type !== "popup.search") return answer(type, payload)
      if (failed) return [personal]
      failed = true
      throw new Error("Search unavailable")
    }
    render(<Popup place={newListPlace()} />)
    await screen.findByRole("button", { name: "Generator" })
    const search = screen.getByRole("searchbox")
    fireEvent.change(search, { target: { value: "Router" } })
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }))
    expect(await screen.findByText("Router")).toBeTruthy()
    expect(screen.getByDisplayValue("Router")).toBe(search)
  })

  it("labels the combined tab by scope without switching providers", async () => {
    answerWith([
      { ...vault("apple", "Passwords", "ready", "First"), kind: "apple" },
      vault("bw", "Work", "ready", "Second"),
    ])
    render(<Popup place={newListPlace()} />)
    const combined = await screen.findByRole("tab", {
      name: "This site",
      selected: true,
    })
    const search = screen.getByRole("searchbox")
    fireEvent.change(search, { target: { value: "   " } })
    expect(screen.getByRole("tab", { name: "This site" })).toBe(combined)

    const bitwarden = screen.getByRole("tab", { name: "Bitwarden" })
    fireEvent.click(bitwarden)
    fireEvent.change(search, { target: { value: "other.test" } })
    expect(screen.getByRole("tab", { name: "All" })).toBe(combined)
    fireEvent.keyDown(search, { key: "Escape" })
    expect(screen.getByRole("tab", { name: "This site" })).toBe(combined)
    expect(screen.getByRole("tab", { selected: true })).toBe(bitwarden)
  })

  it("loads the library on first use and honors ArrowDown while it is still opening", async () => {
    const { library, resolve } = renderPendingLibrary()
    const passwords = await screen.findByRole("tab", { name: "Passwords" })
    fireEvent.click(passwords)
    expect(library).not.toHaveBeenCalled()
    const bw = screen.getByRole("tab", { name: "Bitwarden" })
    fireEvent.click(bw)
    bw.focus()
    fireEvent.keyDown(bw, { key: "ArrowDown" })
    await resolve()
    await waitFor(() => expect(focusedRowKey()).toBe("bw:login-0"))
    fireEvent.click(passwords)
    fireEvent.click(bw)
    expect(screen.getByText("Second")).toBeTruthy()
    expect(library).toHaveBeenCalledTimes(1)
  })

  it("starts loading on a primary press and cancels a pending focus when the user moves away", async () => {
    const { library, resolve } = renderPendingLibrary()
    const bw = await screen.findByRole("tab", { name: "Bitwarden" })
    fireEvent.pointerDown(bw, { button: 2 })
    expect(library).not.toHaveBeenCalled()
    fireEvent.pointerDown(bw, { button: 0 })
    expect(library).toHaveBeenCalledTimes(1)
    fireEvent.click(bw)
    bw.focus()
    fireEvent.keyDown(bw, { key: "ArrowDown" })
    const search = screen.getByRole("searchbox")
    search.focus()
    await resolve()
    await screen.findByText("Second")
    expect(document.activeElement).toBe(search)
    expect(library).toHaveBeenCalledTimes(1)
  })

  it("does not ask locked accounts for their library", async () => {
    answerWith([vault("bw", "Work", "locked")])
    const answer = vi.fn(background.answer)
    background.answer = answer
    render(<Popup place={newListPlace()} />)
    await screen.findByText("Unlock Bitwarden")
    expect(answer).not.toHaveBeenCalledWith("popup.allItems", null)
  })

  it("shows Passwords immediately while the Bitwarden library is pending", async () => {
    const apple = {
      ...vault("apple", "Passwords", "ready", "First"),
      kind: "apple" as const,
    }
    answerWith([apple, vault("bw", "Work", "ready", "Second")])
    const answer = background.answer
    background.answer = (type, payload) =>
      type === "popup.allItems" ? new Promise(() => {}) : answer(type, payload)
    render(<Popup place={newListPlace()} />)
    const passwords = await screen.findByRole("tab", { name: "Passwords" })
    fireEvent.click(screen.getByRole("tab", { name: "Bitwarden" }))
    fireEvent.click(passwords)
    expect(await screen.findByText("First")).toBeTruthy()
    const header = screen.getByRole("banner")
    expect(header.textContent).not.toContain("example.com")
    expect(within(header).getByRole("heading", { name: "Vaults" })).toBeTruthy()
    expect(screen.queryByText("example.com · First")).toBeNull()
    expect(screen.queryByTitle("Show or hide")).toBeNull()
    expect(passwords.title).toBe("Passwords (1)")
    fireEvent.keyDown(passwords, { key: "ArrowDown" })
    expect(focusedRowKey()).toBe("apple:login-0")
  })

  it("remembers a separate scroll position for each provider and the site", async () => {
    const apple = {
      ...vault("apple", "Passwords", "ready", "First"),
      kind: "apple" as const,
    }
    answerWith([apple, vault("bw", "Work", "ready", "Second")])
    const place = newListPlace()
    render(<Popup place={place} />)
    await screen.findByRole("tablist")
    const scroller = document
      .querySelector("[data-row]")
      ?.closest(".overflow-y-auto")
    if (!(scroller instanceof HTMLElement)) throw new Error("Missing list")
    scroller.scrollTop = 123
    fireEvent.click(screen.getByRole("tab", { name: "Passwords" }))
    expect(scroller.scrollTop).toBe(0)
    scroller.scrollTop = 45
    fireEvent.click(screen.getByRole("tab", { name: "Bitwarden" }))
    await screen.findByText("Second")
    expect(scroller.scrollTop).toBe(0)
    scroller.scrollTop = 500
    fireEvent.click(screen.getByRole("tab", { name: "This site" }))
    expect(scroller.scrollTop).toBe(123)
    fireEvent.click(screen.getByRole("tab", { name: "Passwords" }))
    expect(scroller.scrollTop).toBe(45)
    fireEvent.click(screen.getByRole("tab", { name: "Bitwarden" }))
    expect(scroller.scrollTop).toBe(500)
    const search = screen.getByRole("searchbox")
    fireEvent.change(search, { target: { value: "example.com" } })
    fireEvent.click(screen.getByRole("tab", { name: "Passwords" }))
    fireEvent.keyDown(search, { key: "Escape" })
    expect(scroller.scrollTop).toBe(45)
    fireEvent.click(screen.getByRole("tab", { name: "Bitwarden" }))
    expect(scroller.scrollTop).toBe(500)
  })

  it("opens the whole Bitwarden library from its tab even when this site has matches", async () => {
    const apple = {
      ...vault("apple", "Passwords", "ready", "First"),
      kind: "apple" as const,
    }
    const work = vault("bw", "Work", "ready", "Second")
    answerWith([apple, work])
    const answer = background.answer
    background.answer = (type, payload) =>
      type === "popup.allItems"
        ? [{ ...work, notes: [{ id: "note", name: "Library note" }] }]
        : answer(type, payload)
    render(<Popup place={newListPlace()} />)
    fireEvent.click(await screen.findByRole("tab", { name: "Bitwarden" }))
    expect(await screen.findByText("Library note")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Folders" })).toBeTruthy()
    fireEvent.click(screen.getByRole("tab", { name: "This site" }))
    expect(screen.queryByText("Library note")).toBeNull()
    expect(screen.queryByRole("button", { name: "Folders" })).toBeNull()
  })

  it("gives the focus back to the row whose details were opened", async () => {
    answerWith([vault("bw", "Personal", "ready", "First", "Second", "Third")])
    render(<Popup place={newListPlace()} />)
    const second = (await screen.findByText("Second")).closest("[data-row]")
    expect(second).not.toBeNull()

    fireEvent.click(second as Element)
    fireEvent.click(await screen.findByRole("button", { name: "Back" }))

    await waitFor(() => expect(focusedRowKey()).toBe("bw:login-1"))
  })

  it("leaves the focus where the user put it when the opened item is gone on return", async () => {
    slowFrames()
    const place = newListPlace()
    answerWith([vault("bw", "Personal", "ready", "First", "Second", "Third")])
    render(<Popup place={place} />)
    fireEvent.click(await screen.findByText("Third"))

    // The item was deleted from its details, which also drops the list that was kept.
    answerWith([vault("bw", "Personal", "ready", "First")])
    delete place.loaded
    fireEvent.click(await screen.findByRole("button", { name: "Back" }))
    const first = (await screen.findByText("First")).closest("[data-row]")
    if (!(first instanceof HTMLElement)) throw new Error("No row for First")
    first.focus()

    // Longer than the list looks for the row that is gone.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500))
    })
    expect(focusedRowKey()).toBe("bw:login-0")
  })

  it("shows the list at once on return, before the vaults are read again", async () => {
    answerWith([vault("bw", "Personal", "ready", "First", "Second")])
    render(<Popup place={newListPlace()} />)
    fireEvent.click(await screen.findByText("Second"))
    const unanswered = new Promise(() => {})
    background.answer = () => unanswered
    fireEvent.click(await screen.findByRole("button", { name: "Back" }))
    expect(screen.getByText("First")).toBeTruthy()
    await waitFor(() => expect(focusedRowKey()).toBe("bw:login-1"))
  })

  it("keeps the opened result in reach on return while the search runs again", async () => {
    const personal = vault("bw", "Personal", "ready", "Intranet", "Router")
    answerWith([personal])
    const answerPage = background.answer
    let searches = 0
    background.answer = (type, payload) => {
      if (type !== "popup.search") return answerPage(type, payload)
      searches += 1
      return searches === 1 ? [personal] : new Promise(() => {})
    }
    render(<Popup place={newListPlace()} />)
    fireEvent.change(await screen.findByRole("searchbox"), {
      target: { value: "example" },
    })
    fireEvent.click(await screen.findByText("Router"))
    fireEvent.click(await screen.findByRole("button", { name: "Back" }))
    await waitFor(() => expect(searches).toBe(2))
    expect(focusedRowKey()).toBe("bw:login-1")
    expect(screen.getByText("Router").closest("[inert]")).toBeNull()
  })

  it("puts the results out of reach after a change until the search ran again", async () => {
    const personal = vault("bw", "Personal", "ready", "Router")
    answerWith([personal])
    const answerPage = background.answer
    let searching = Promise.withResolvers<VaultView[]>()
    background.answer = (type, payload) =>
      type === "popup.search" ? searching.promise : answerPage(type, payload)
    render(<Popup place={newListPlace()} />)
    fireEvent.change(await screen.findByRole("searchbox"), {
      target: { value: "example" },
    })
    searching.resolve([personal])
    const result = await screen.findByText("Router")
    expect(result.closest("[inert]")).toBeNull()

    searching = Promise.withResolvers()
    fireEvent.click(screen.getByRole("button", { name: "Sync vaults" }))
    await waitFor(() => expect(result.closest("[inert]")).not.toBeNull())
    searching.resolve([personal])
    await waitFor(() =>
      expect(screen.getByText("Router").closest("[inert]")).toBeNull(),
    )
  })

  it("leaves a vault folded in the results of a slow search", async () => {
    const work = vault("bw-work", "Work", "ready", "Intranet")
    const home = {
      ...vault("apple", "Passwords", "ready", "Router"),
      kind: "apple" as const,
    }
    answerWith([work, home])
    const answerPage = background.answer
    let searching = Promise.withResolvers<VaultView[]>()
    background.answer = (type, payload) =>
      type === "popup.search" ? searching.promise : answerPage(type, payload)
    render(<Popup place={newListPlace()} />)
    const search = await screen.findByRole("searchbox")
    fireEvent.change(search, { target: { value: "exam" } })
    searching.resolve([work, home])
    await screen.findByText("example.com · Router")
    await screen.findByText("Intranet")
    fireEvent.click(screen.getByRole("button", { name: "Work" }))
    await waitFor(() => expect(screen.queryByText("Intranet")).toBeNull())

    searching = Promise.withResolvers()
    fireEvent.change(search, { target: { value: "example" } })
    await screen.findByText(t("common.loading"))
    searching.resolve([work, home])
    await screen.findByText("example.com · Router")
    expect(screen.queryByText("Intranet")).toBeNull()
  })

  it("picks out no unlock card and offers no Add while nothing is unlocked", async () => {
    answerWith([
      vault("bw-work", "Work", "locked"),
      vault("bw-home", "Home", "locked"),
    ])
    render(<Popup place={newListPlace()} />)

    await screen.findByRole("button", { name: /Work/ })
    expect(document.activeElement).toBe(document.body)
    expect(screen.queryByRole("button", { name: "Add item" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Lock all" })).toBeNull()
  })

  it("gives each unlocked vault a lock named after it only while several are unlocked", async () => {
    answerWith([
      vault("bw-work", "Work", "ready", "Intranet"),
      vault("bw-home", "Home", "ready", "Router"),
    ])
    render(<Popup place={newListPlace()} />)

    expect(
      await screen.findByRole("button", { name: "Lock Work" }),
    ).toBeTruthy()
    expect(screen.getByRole("button", { name: "Lock Home" })).toBeTruthy()
    cleanup()

    answerWith([vault("bw", "Personal", "ready", "Intranet")])
    render(<Popup place={newListPlace()} />)
    await screen.findByText("Intranet")
    expect(screen.queryByRole("button", { name: "Lock Personal" })).toBeNull()
  })

  it("folds a vault from its name alone in the Tab order and for a screen reader", async () => {
    answerWith([
      vault("bw-work", "Work", "ready", "Intranet"),
      vault("bw-home", "Home", "ready", "Router"),
    ])
    render(<Popup place={newListPlace()} />)

    const chevrons = await screen.findAllByTitle("Show or hide")
    expect(chevrons.map((chevron) => chevron.tabIndex)).toEqual([-1, -1])
    const toggle = screen.getByRole("button", { name: "Work", expanded: true })
    expect(chevrons[0]?.getAttribute("for")).toBe(toggle.id)
    expect(chevrons[0]?.tagName).toBe("LABEL")
    expect(screen.queryAllByRole("button", { name: "Show or hide" })).toEqual(
      [],
    )
  })

  it("keeps healthy accounts visible and retries a failed library without losing the tab", async () => {
    const home = vault("bw-home", "Home", "ready", "Router")
    const work = vault("bw-work", "Work", "ready", "Intranet")
    answerWith([
      { ...vault("apple", "Passwords", "ready"), kind: "apple" },
      work,
      home,
    ])
    const answer = background.answer
    let failed = true
    background.answer = (type, payload) => {
      if (type !== "popup.allItems") return answer(type, payload)
      return [
        failed ? { ...work, logins: [], error: "Connection lost" } : work,
        home,
      ]
    }
    render(<Popup place={newListPlace()} />)
    fireEvent.click(await screen.findByRole("tab", { name: "Bitwarden" }))
    const retry = await screen.findByRole("button", { name: "Try again" })
    expect(screen.getByText("Router")).toBeTruthy()
    expect(screen.queryByText("Intranet")).toBeNull()
    failed = false
    fireEvent.click(retry)
    await screen.findByText("Intranet")
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    expect(
      screen.getByRole("tab", { name: "Bitwarden", selected: true }),
    ).toBeTruthy()
  })

  it("leads with the server when two accounts share an email", async () => {
    const email = "someone@example.test"
    const accounts = ["north.example.test", "south.example.test"].map(
      (server) => ({
        ...vault(server, `${email} · ${server}`, "ready", server),
        labelLines: [email, server],
      }),
    )
    answerWith(accounts)
    render(<Popup place={newListPlace()} />)
    const picker = await screen.findByRole("button", {
      name: "Bitwarden account",
    })
    fireEvent.click(picker)
    const north = await screen.findByRole("menuitemradio", {
      name: /north.example.test/,
    })
    expect(north.textContent).toMatch(/^north\.example\.test/)
    fireEvent.click(north)
    await waitFor(() => expect(picker.textContent).toBe("north.example.test"))
    expect(picker.title).toBe(`${email} · north.example.test`)
  })

  it("uses one account picker instead of duplicating filters on each heading", async () => {
    const work = vault("bw-work", "Work", "ready", "Intranet")
    const home = vault("bw-home", "Home", "ready", "Router")
    // A page with no logins of its own lists every item, under each vault's heading.
    background.answer = (type) => {
      switch (type) {
        case "popup.state":
          return {
            page: { url: "https://other.test", host: "other.test" },
            vaults: [work, home].map((each) => ({ ...each, logins: [] })),
          }
        case "popup.allItems":
          return [work, home]
        case "apple.checkSetup":
          return { reached: true }
        default:
          return null
      }
    }
    render(<Popup place={newListPlace()} />)

    expect(
      await screen.findByRole("button", { name: "Bitwarden account" }),
    ).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Folders/ })).toBeNull()
  })

  it("replaces cached notes with empty folders when unlock sync finishes", async () => {
    const personal = {
      ...vault("bw", "Personal", "ready"),
      syncVersion: "cached",
      groups: {
        folders: [{ id: "folder", name: "abc" }],
        organizations: [],
        collections: [],
      },
      notes: [
        {
          id: "note",
          name: "abc",
          grouping: {
            folderId: "folder",
            organizationId: null,
            collectionIds: [],
          },
        },
      ],
    }
    answerWith([personal])
    const place = newListPlace()
    place.itemFilter = "all"
    render(<Popup place={place} />)
    fireEvent.click(await screen.findByText("abc"))
    await waitFor(() => expect(screen.getAllByText("abc")).toHaveLength(2))
    answerWith([
      {
        ...personal,
        syncVersion: "fresh",
        notes: [],
        groups: {
          ...personal.groups,
          folders: [...personal.groups.folders, { id: "new", name: "Empty" }],
        },
      },
    ])
    await act(async () => {
      await fakeBrowser.storage.local.set({ [VAULTS_CHANGED_KEY]: 2 })
    })
    await screen.findByText("Empty")
    expect(screen.getAllByText("abc")).toHaveLength(1)
  })

  it("drops stale trash rows when the unlocked vault changes", async () => {
    const personal = vault("bw", "Personal", "ready")
    const item = {
      id: "old",
      name: "Old note",
      kind: "note" as const,
      editable: true,
      deletedAt: 1,
    }
    answerWith([{ ...personal, syncVersion: "cached", trashed: [item] }])
    const place = newListPlace()
    place.itemFilter = "trash"
    render(<Popup place={place} />)
    await screen.findByText("Old note")
    answerWith([{ ...personal, syncVersion: "fresh", trashed: [] }])
    await act(async () => {
      await fakeBrowser.storage.local.set({ [VAULTS_CHANGED_KEY]: 3 })
    })
    await waitFor(() => expect(screen.queryByText("Old note")).toBeNull())
  })

  it("checks status without re-reading an idle vault on a sync signal", async () => {
    answerWith([vault("bw", "Personal", "ready", "Alpha")])
    const answer = vi.fn(background.answer)
    background.answer = answer
    render(<Popup place={newListPlace()} />)
    await screen.findByText("Alpha")
    answer.mockClear()
    await act(async () => {
      await fakeBrowser.storage.local.set({ [VAULTS_CHANGED_KEY]: 1 })
    })
    expect(answer.mock.calls).toEqual([["popup.state", { statusOnly: true }]])
    expect(screen.getByText("Alpha")).toBeTruthy()
  })

  it.each(["Enter", "ArrowDown"])(
    "uses the new results for a fast %s",
    async (key) => {
      const personal = vault("bw", "Personal", "ready", "Alpha", "Beta")
      answerWith([personal])
      const answerPage = background.answer
      background.answer = (type, payload) => {
        if (type !== "popup.search") return answerPage(type, payload)
        const logins = personal.logins.filter(
          (login) => isRecord(payload) && login.title === payload.query,
        )
        return [{ ...personal, logins }]
      }
      const place = newListPlace()
      render(<Popup place={place} />)
      const search = await screen.findByRole("searchbox")
      search.focus()
      fireEvent.change(search, { target: { value: "Alpha" } })
      await screen.findByText("Alpha")
      fireEvent.change(search, { target: { value: "Beta" } })
      // The earlier result stays in view for a moment, though out of reach.
      expect(screen.getByText("Alpha").closest("[inert]")).toBeTruthy()
      fireEvent.keyDown(search, { key })
      await waitFor(() =>
        expect(key === "Enter" ? place.openedItem : focusedRowKey()).toBe(
          "bw:login-1",
        ),
      )
    },
  )

  it("cancels a queued Enter when the user continues typing", async () => {
    const personal = vault("bw", "Personal", "ready", "Alpha")
    answerWith([personal])
    const answerPage = background.answer
    background.answer = (type, payload) =>
      type === "popup.search" ? [personal] : answerPage(type, payload)
    render(<Popup place={newListPlace()} />)
    const search = await screen.findByRole("searchbox")
    search.focus()
    fireEvent.change(search, { target: { value: "Al" } })
    fireEvent.keyDown(search, { key: "Enter" })
    fireEvent.change(search, { target: { value: "Alp" } })
    await screen.findByText("Alpha")
    expect(document.activeElement).toBe(search)
  })

  it("tells a screen reader how many items a search found once it settles", async () => {
    const personal = vault("bw", "Personal", "ready", "Intranet", "Router")
    answerWith([personal])
    const answerPage = background.answer
    background.answer = (type, payload) => {
      if (type !== "popup.search") return answerPage(type, payload)
      const query =
        isRecord(payload) && typeof payload.query === "string"
          ? payload.query
          : ""
      const logins = personal.logins.filter((login) =>
        login.title.toLowerCase().includes(query),
      )
      return [{ ...personal, logins }]
    }
    render(
      <>
        <Popup place={newListPlace()} />
        <Announcer />
      </>,
    )
    const search = await screen.findByRole("searchbox", { name: "Search" })
    const region = screen.getByRole("status")

    fireEvent.change(search, { target: { value: "r" } })
    await within(region).findByText("Found 2 items.", {}, { timeout: 2000 })
    fireEvent.change(search, { target: { value: "ro" } })
    await within(region).findByText("Found 1 item.", {}, { timeout: 2000 })
    fireEvent.change(search, { target: { value: "rz" } })
    await within(region).findByText(
      t("popup.main.noResults", { query: "rz" }),
      {},
      { timeout: 2000 },
    )
  })

  it("does not read a search's count again on coming back from an item", async () => {
    const personal = vault("bw", "Personal", "ready", "Intranet", "Router")
    answerWith([personal])
    const answerPage = background.answer
    background.answer = (type, payload) =>
      type === "popup.search" ? [personal] : answerPage(type, payload)
    render(
      <>
        <Popup place={newListPlace()} />
        <Announcer />
      </>,
    )
    const search = await screen.findByRole("searchbox", { name: "Search" })
    const region = screen.getByRole("status")
    fireEvent.change(search, { target: { value: "example" } })
    const announced = await within(region).findByText(
      "Found 2 items.",
      {},
      { timeout: 2000 },
    )

    const row = (await screen.findByText("Router")).closest("[data-row]")
    expect(row).not.toBeNull()
    fireEvent.click(row as Element)
    fireEvent.click(await screen.findByRole("button", { name: "Back" }))
    await screen.findByText("Router")
    await new Promise((resolve) => setTimeout(resolve, 800))

    // A second announcement of the same text replaces the region's element.
    expect([null, announced]).toContain(
      within(region).queryByText("Found 2 items."),
    )
  })

  it("keeps the search and its query stable while viewing a locked provider", async () => {
    answerWith([
      { ...vault("apple", "Passwords", "ready", "First"), kind: "apple" },
      vault("bw", "Work", "locked"),
    ])
    render(<Popup place={newListPlace()} />)
    const passwords = await screen.findByRole("tab", { name: "Passwords" })
    const search = screen.getByRole<HTMLInputElement>("searchbox")
    expect(search.placeholder).toBe("Search")
    expect(search.title).toBe("Search site logins or a website")
    fireEvent.click(passwords)
    fireEvent.change(search, { target: { value: "First" } })
    fireEvent.click(screen.getByRole("tab", { name: "Bitwarden" }))
    expect(screen.getByRole("searchbox")).toBe(search)
    expect(search.disabled).toBe(true)
    expect(search.value).toBe("First")
    expect(screen.getByRole("tab", { name: "All" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull()
    fireEvent.click(passwords)
    expect(search.disabled).toBe(false)
    expect(search.value).toBe("First")
  })

  it("keeps the focus on Sync while it runs and tells a screen reader it synced", async () => {
    answerWith([vault("bw", "Personal", "ready", "First")])
    const answerPage = background.answer
    let finishSync = () => {}
    background.answer = (type, payload) =>
      type === "popup.syncAll"
        ? new Promise((resolve) => {
            finishSync = () => resolve(null)
          })
        : answerPage(type, payload)
    render(
      <>
        <Popup place={newListPlace()} />
        <Announcer />
      </>,
    )
    const sync = await screen.findByRole("button", { name: "Sync vaults" })
    const region = screen.getByRole("status")

    sync.focus()
    fireEvent.click(sync)
    await waitFor(() => expect(sync.getAttribute("aria-busy")).toBe("true"))
    expect(sync.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(sync)

    finishSync()
    await within(region).findByText("Synced.")
    expect(document.activeElement).toBe(sync)
  })

  it("offers Add once a vault is unlocked", async () => {
    answerWith([vault("bw", "Personal", "ready", "First")])
    render(<Popup place={newListPlace()} />)

    await screen.findByText("First")
    expect(
      screen.getByRole("button", { name: "Add item" }).hasAttribute("disabled"),
    ).toBe(false)
  })
})
