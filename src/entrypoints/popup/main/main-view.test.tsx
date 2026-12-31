// @vitest-environment happy-dom

import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { useState } from "react"
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  type BackgroundApi,
  VAULTS_CHANGED_KEY,
  type VaultView,
} from "@/background/api"
import { Announcer } from "@/components/keyward/announcer"
import {
  changeValue,
  findButton,
  getButton,
  queryButton,
  render,
} from "@/components/keyward/test-support"
import { isRecord } from "@/lib/guards"
import { currentLanguage, setLanguage, t } from "@/lib/i18n"
import { announceCodeChange, announceVaultLock } from "@/lib/popup-session"
import { bitwardenAccount } from "@/lib/providers/test-support"
import { OpenOptionsContext } from "../header"
import { background, requested } from "../test-support"
import type { View } from "../views"
import { type ListPlace, newListPlace } from "./list-place"
import { MainView } from "./main-view"

function vault(
  id: string,
  label: string,
  status: VaultView["status"],
  ...titles: string[]
): VaultView {
  return {
    ...bitwardenAccount(id, label, status),
    logins: titles.map((title, index) => ({
      id: `login-${index}`,
      username: `user${index}@example.com`,
      title,
      host: "example.com",
    })),
  }
}

function appleVault(...titles: string[]): VaultView {
  return { ...vault("apple", "Passwords", "ready", ...titles), kind: "apple" }
}

/** Override just one response, keeping the page and the library independent. */
function replyTo<K extends "popup.search" | "popup.allItems" | "popup.syncAll">(
  method: K,
  reply: (
    payload: unknown,
  ) => BackgroundApi[K]["result"] | Promise<BackgroundApi[K]["result"]>,
) {
  const original = background.answer
  background.answer = (type, payload) =>
    type === method ? reply(payload) : original(type, payload)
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

const focusedRowKey = () =>
  document.activeElement instanceof HTMLElement
    ? (document.activeElement.dataset.row ?? null)
    : null

beforeEach(() => {
  // happy-dom lays nothing out; the list draws its rows only for a scroll area with a size.
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600)
})

function renderPendingLibrary() {
  const work = vault("bw", "Work", "ready", "Second")
  answerWith([appleVault("First"), work])
  const pending = Promise.withResolvers<VaultView[]>()
  const library = vi.fn(() => pending.promise)
  replyTo("popup.allItems", library)
  render(<Popup place={newListPlace()} />)
  return { library, resolve: () => act(async () => pending.resolve([work])) }
}

describe("popup main view", () => {
  it("combines a local nickname match with Bitwarden results, then refreshes only the website search on a code change", async () => {
    const personal = vault("bw", "Personal", "ready", "Team vault")
    const apple: VaultView = {
      ...appleVault(),
      logins: [
        { id: "local", username: "sample", title: "Example", nickname: "Café" },
      ],
    }
    const remote = {
      ...apple,
      logins: [{ id: "remote", username: "remote", title: "remote.test" }],
    }
    answerWith([apple, personal])
    replyTo("popup.search", (payload) => {
      if (!isRecord(payload)) throw new Error("Missing search payload")
      if (payload.scope === "apple") return [{ ...remote, logins: [] }]
      return [
        payload.query === "cafe" ? { ...apple, logins: [] } : remote,
        personal,
      ]
    })
    render(<Popup place={newListPlace()} />)
    await screen.findByRole("tab", { name: "This site" })
    const search = screen.getByRole("searchbox")
    changeValue(search, "cafe")
    await waitFor(() => expect(requested("popup.search")).toHaveLength(1))
    await screen.findByText("Café")
    expect(screen.getByText("Team vault")).toBeTruthy()
    changeValue(search, "remote.test")
    await screen.findByText("remote.test")
    expect(screen.queryByText("Café")).toBeNull()
    await act(async () => announceCodeChange())
    await waitFor(() => expect(screen.queryByText("remote.test")).toBeNull())
    expect(screen.getByText("Team vault")).toBeTruthy()
    expect(requested("popup.search").at(-1)?.[1]).toEqual({
      query: "remote.test",
      scope: "apple",
    })
  })

  it("offers a retry after a failed search without clearing the query", async () => {
    const personal = vault("bw", "Personal", "ready", "Router")
    answerWith([personal])
    let failed = false
    replyTo("popup.search", () => {
      if (failed) return [personal]
      failed = true
      throw new Error("Search unavailable")
    })
    render(<Popup place={newListPlace()} />)
    await findButton("Generator")
    const search = screen.getByRole("searchbox")
    changeValue(search, "Router")
    fireEvent.click(await findButton("Try again"))
    expect(await screen.findByText("Router")).toBeTruthy()
    expect(screen.getByDisplayValue("Router")).toBe(search)
  })

  it("labels the combined tab by scope without switching providers", async () => {
    answerWith([appleVault("First"), vault("bw", "Work", "ready", "Second")])
    render(<Popup place={newListPlace()} />)
    const combined = await screen.findByRole("tab", {
      name: "This site",
      selected: true,
    })
    const search = screen.getByRole("searchbox")
    changeValue(search, "   ")
    expect(screen.getByRole("tab", { name: "This site" })).toBe(combined)

    const bitwarden = screen.getByRole("tab", { name: "Bitwarden" })
    fireEvent.click(bitwarden)
    changeValue(search, "other.test")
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

  it("shows Passwords immediately while the Bitwarden library is pending", async () => {
    renderPendingLibrary()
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
    answerWith([appleVault("First"), vault("bw", "Work", "ready", "Second")])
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
    replyTo("popup.search", () => [
      appleVault("Match"),
      vault("bw", "Work", "ready", "Result"),
    ])
    changeValue(search, "example.com")
    await screen.findByText("Result")
    scroller.scrollTop = 70
    fireEvent.click(screen.getByRole("tab", { name: "Passwords" }))
    await waitFor(() => expect(scroller.hasAttribute("aria-busy")).toBe(false))
    scroller.scrollTop = 84
    fireEvent.click(screen.getByRole("tab", { name: "Bitwarden" }))
    await screen.findByText("Result")
    expect(scroller.scrollTop).toBe(70)
    fireEvent.click(screen.getByRole("tab", { name: "Passwords" }))
    await waitFor(() => expect(scroller.hasAttribute("aria-busy")).toBe(false))
    expect(scroller.scrollTop).toBe(84)
    fireEvent.keyDown(search, { key: "Escape" })
    expect(scroller.scrollTop).toBe(45)
    fireEvent.click(screen.getByRole("tab", { name: "Bitwarden" }))
    expect(scroller.scrollTop).toBe(500)
  })

  it("opens the whole Bitwarden library from its tab even when this site has matches", async () => {
    const apple = appleVault("First")
    const work = vault("bw", "Work", "ready", "Second")
    answerWith([apple, work])
    replyTo("popup.allItems", () => [
      { ...work, notes: [{ id: "note", name: "Library note" }] },
    ])
    render(<Popup place={newListPlace()} />)
    fireEvent.click(await screen.findByRole("tab", { name: "Bitwarden" }))
    expect(await screen.findByText("Library note")).toBeTruthy()
    expect(getButton("Folders")).toBeTruthy()
    fireEvent.click(screen.getByRole("tab", { name: "This site" }))
    expect(screen.queryByText("Library note")).toBeNull()
    expect(queryButton("Folders")).toBeNull()
  })

  it("leaves the focus where the user put it when the opened item is gone on return", async () => {
    const place = newListPlace()
    answerWith([vault("bw", "Personal", "ready", "First", "Second", "Third")])
    render(<Popup place={place} />)
    fireEvent.click(await screen.findByText("Third"))

    // The item was deleted from its details, which also drops the list that was kept.
    answerWith([vault("bw", "Personal", "ready", "First")])
    delete place.loaded
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
    })
    fireEvent.click(await findButton("Back"))
    const first = (await screen.findByText("First")).closest("[data-row]")
    if (!(first instanceof HTMLElement)) throw new Error("No row for First")
    first.focus()

    act(() => vi.advanceTimersByTime(500))
    expect(focusedRowKey()).toBe("bw:login-0")
  })

  it("restores the cached list and row focus before the vaults are read again", async () => {
    answerWith([vault("bw", "Personal", "ready", "First", "Second")])
    render(<Popup place={newListPlace()} />)
    fireEvent.click(await screen.findByText("Second"))
    const unanswered = new Promise<never>(() => {})
    background.answer = () => unanswered
    fireEvent.click(await findButton("Back"))
    expect(screen.getByText("First")).toBeTruthy()
    await waitFor(() => expect(focusedRowKey()).toBe("bw:login-1"))
  })

  it("keeps the opened result in reach on return while the search runs again", async () => {
    const personal = vault("bw", "Personal", "ready", "Intranet", "Router")
    answerWith([personal])
    let searches = 0
    replyTo("popup.search", () => {
      searches += 1
      return searches === 1 ? [personal] : new Promise(() => {})
    })
    render(
      <>
        <Popup place={newListPlace()} />
        <Announcer />
      </>,
    )
    changeValue(await screen.findByRole("searchbox"), "example")
    await within(screen.getByRole("status")).findByText("Found 2 items.")
    fireEvent.click(await screen.findByText("Router"))
    fireEvent.click(await findButton("Back"))
    await waitFor(() => expect(searches).toBe(2))
    expect(focusedRowKey()).toBe("bw:login-1")
    expect(screen.getByText("Router").closest("[inert]")).toBeNull()
  })

  it("puts the results out of reach after a change until the search ran again", async () => {
    const personal = vault("bw", "Personal", "ready", "Router")
    answerWith([personal])
    let searching = Promise.withResolvers<VaultView[]>()
    replyTo("popup.search", () => searching.promise)
    render(<Popup place={newListPlace()} />)
    changeValue(await screen.findByRole("searchbox"), "example")
    searching.resolve([personal])
    await waitFor(() =>
      expect(screen.getByText("Router").closest("[inert]")).toBeNull(),
    )
    const result = screen.getByText("Router")

    searching = Promise.withResolvers()
    fireEvent.click(getButton("Sync vaults"))
    await waitFor(() => expect(result.closest("[inert]")).not.toBeNull())
    searching.resolve([personal])
    await waitFor(() =>
      expect(screen.getByText("Router").closest("[inert]")).toBeNull(),
    )
  })

  it("leaves a vault folded in the results of a slow search", async () => {
    const work = vault("bw-work", "Work", "ready", "Intranet")
    const home = appleVault("Router")
    answerWith([work, home])
    let searching = Promise.withResolvers<VaultView[]>()
    replyTo("popup.search", () => searching.promise)
    render(<Popup place={newListPlace()} />)
    const search = await screen.findByRole("searchbox")
    changeValue(search, "exam")
    searching.resolve([work, home])
    await screen.findByText("example.com · Router")
    await screen.findByText("Intranet")
    fireEvent.click(getButton("Work"))
    await waitFor(() => expect(screen.queryByText("Intranet")).toBeNull())

    searching = Promise.withResolvers()
    changeValue(search, "example")
    await screen.findByText(t("common.loading"))
    expect(search.getAttribute("aria-busy")).toBe("true")
    expect(
      screen.getByText("example.com · Router").closest("[inert]"),
    ).toBeTruthy()
    expect(document.querySelector('[data-slot="skeleton"]')).toBeNull()
    searching.resolve([work, home])
    await waitFor(() => expect(search.hasAttribute("aria-busy")).toBe(false))
    expect(
      screen.getByText("example.com · Router").closest("[inert]"),
    ).toBeNull()
    expect(screen.queryByText("Intranet")).toBeNull()
    fireEvent.keyDown(search, { key: "Escape" })
    await screen.findByText("Intranet")
  })

  it("opens locked vaults without flashing search, loading the library or enabling item actions", async () => {
    answerWith([
      vault("bw-work", "Work", "locked"),
      vault("bw-home", "Home", "locked"),
    ])
    render(<Popup place={newListPlace()} />)
    // Inspect the initial commit before the asynchronous vault state arrives.
    expect(requested("popup.state")).toEqual([
      ["popup.state", { deferCodes: true }],
    ])
    expect(screen.queryByRole("searchbox")).toBeNull()
    await findButton(/Work/)
    expect(screen.queryByRole("searchbox")).toBeNull()
    expect(background.requests).not.toContainEqual(["popup.allItems", null])
    expect(document.activeElement).toBe(document.body)
    expect(queryButton("Add item")).toBeNull()
    expect(queryButton("Lock all")).toBeNull()
  })

  it("gives each unlocked vault a lock named after it only while several are unlocked", async () => {
    answerWith([
      vault("bw-work", "Work", "ready", "Intranet"),
      vault("bw-home", "Home", "ready", "Router"),
    ])
    render(<Popup place={newListPlace()} />)

    expect(await findButton("Lock Work")).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole("searchbox"))
    expect(getButton("Lock Home")).toBeTruthy()
    cleanup()

    answerWith([vault("bw", "Personal", "ready", "Intranet")])
    render(<Popup place={newListPlace()} />)
    await screen.findByText("Intranet")
    expect(queryButton("Lock Personal")).toBeNull()
    expect(getButton("Add item").disabled).toBe(false)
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
    answerWith([appleVault(), work, home])
    let failed = true
    replyTo("popup.allItems", () => {
      return [
        failed ? { ...work, logins: [], error: "Connection lost" } : work,
        home,
      ]
    })
    render(<Popup place={newListPlace()} />)
    fireEvent.click(await screen.findByRole("tab", { name: "Bitwarden" }))
    const retry = await findButton("Try again")
    expect(screen.getByText("Router")).toBeTruthy()
    expect(screen.queryByText("Intranet")).toBeNull()
    failed = false
    fireEvent.click(retry)
    await screen.findByText("Intranet")
    expect(queryButton("Try again")).toBeNull()
    expect(
      screen.getByRole("tab", { name: "Bitwarden", selected: true }),
    ).toBeTruthy()
  })

  it("distinguishes same-email accounts by server and resets the list position on selection", async () => {
    const email = "someone@example.test"
    const accounts = ["north.example.test", "south.example.test"].map(
      (server) => ({
        ...vault(server, `${email} · ${server}`, "ready", server),
        labelLines: [email, server],
      }),
    )
    answerWith(accounts)
    const place = newListPlace()
    place.itemFilter = "all"
    render(<Popup place={place} />)
    const picker = await findButton("Bitwarden account")
    expect(queryButton("Folders")).toBeNull()
    const list = document.getElementById("item-list")
    if (!list) throw new Error("Missing list")
    list.scrollTop = 150
    fireEvent.scroll(list)
    expect(place.scrollTop).toBe(150)
    fireEvent.click(picker)
    const north = await screen.findByRole("menuitemradio", {
      name: /north.example.test/,
    })
    expect(north.textContent).toMatch(/^north\.example\.test/)
    fireEvent.click(north)
    await waitFor(() => expect(picker.textContent).toBe("north.example.test"))
    expect(picker.title).toBe(`${email} · north.example.test`)
    expect(place.scrollTop).toBe(0)
    expect(list.scrollTop).toBe(0)
    expect(place.groupFilters.accountId).toBe("north.example.test")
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
    render(<Popup place={newListPlace()} />)
    await screen.findByText("Alpha")
    background.requests = []
    await act(async () => {
      await fakeBrowser.storage.local.set({ [VAULTS_CHANGED_KEY]: 1 })
    })
    expect(background.requests).toEqual([["popup.state", { statusOnly: true }]])
    expect(screen.getByText("Alpha")).toBeTruthy()
  })

  it.each(["Enter", "ArrowDown"])(
    "uses the new results for a fast %s",
    async (key) => {
      const personal = vault("bw", "Personal", "ready", "Alpha", "Beta")
      answerWith([personal])
      replyTo("popup.search", (payload) => {
        const logins = personal.logins.filter(
          (login) => isRecord(payload) && login.title === payload.query,
        )
        return [{ ...personal, logins }]
      })
      const place = newListPlace()
      render(<Popup place={place} />)
      const search = await screen.findByRole("searchbox")
      search.focus()
      changeValue(search, "Alpha")
      await screen.findByText("Alpha")
      changeValue(search, "Beta")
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

  it("drops held results at lock even if the last search arrives late", async () => {
    const personal = vault("bw", "Personal", "ready", "Alpha")
    answerWith([personal])
    const pending = Promise.withResolvers<VaultView[]>()
    replyTo("popup.search", () => pending.promise)
    render(<Popup place={newListPlace()} />)
    await screen.findByText("Alpha")
    changeValue(screen.getByRole("searchbox"), "Al")
    await waitFor(() => expect(requested("popup.search")).toHaveLength(1))
    answerWith([vault("bw", "Personal", "locked")])
    await act(() => announceVaultLock("bw"))
    expect(screen.queryByText("Alpha")).toBeNull()
    await act(async () => pending.resolve([personal]))
    expect(screen.queryByText("Alpha")).toBeNull()
  })

  it.each([
    ["zh-CN", "set", "设置", undefined],
    ["en", "设置", "Settings", undefined],
    ["zh-CN", "GENERAL", "通用设置", "general"],
    ["en", "站点", "Site rules", "sites"],
    ["zh-CN", "sites", "站点规则", "sites"],
    ["zh-CN", "email 别名", "邮箱别名", "email"],
    ["en", "密码库", "Vaults", "vaults"],
    ["zh-CN", "GEN 生成", "生成器", undefined],
  ] as const)(
    "finds a localized action in %s with %s",
    async (locale, input, name, hash) => {
      const previous = currentLanguage()
      onTestFinished(() => setLanguage(previous))
      setLanguage(locale)
      answerWith([vault("bw", "Personal", "ready", "Alpha")])
      const open = vi.fn()
      render(
        <OpenOptionsContext value={open}>
          <Popup place={newListPlace()} />
        </OpenOptionsContext>,
      )
      fireEvent.click(await findButton(t("popup.quick.title")))
      const field = screen.getByRole("combobox", {
        name: t("popup.quick.title"),
      })
      changeValue(field, input)
      expect(screen.getByRole("option", { selected: true }).textContent).toBe(
        name,
      )
      fireEvent.keyDown(field, { key: "Enter" })
      expect(screen.queryByRole("dialog")).toBeNull()
      if (name === t("popup.generator.title"))
        expect(getButton("Back")).toBeTruthy()
      else expect(open.mock.calls).toEqual([hash ? [hash] : []])
      expect(requested("popup.search")).toEqual([])
    },
  )

  it("keeps command text local, restores focus on Escape and searches only on selection", async () => {
    answerWith([vault("bw", "Personal", "ready", "Alpha")])
    replyTo("popup.search", () => [])
    render(<Popup place={newListPlace()} />)
    const search = await screen.findByRole<HTMLInputElement>("searchbox")
    const row = await screen.findByText("Alpha")
    fireEvent.keyDown(row.closest("[data-row]") ?? document.body, { key: "a" })
    expect(search.value).toBe("a")
    expect(document.activeElement).toBe(search)
    fireEvent.keyDown(search, { key: "Escape" })
    fireEvent.keyDown(search, { key: "k", metaKey: true, isComposing: true })
    expect(screen.queryByRole("dialog")).toBeNull()
    fireEvent.keyDown(search, { key: "k", metaKey: true })
    const command = await screen.findByRole("combobox", {
      name: "Quick actions",
    })
    fireEvent.keyDown(command, { key: "k", metaKey: true, repeat: true })
    expect(document.activeElement).toBe(command)
    fireEvent.keyDown(command, { key: "k", metaKey: true })
    expect(document.activeElement).toBe(search)
    fireEvent.keyDown(search, { key: "k", ctrlKey: true })
    const reopened = screen.getByRole("combobox", { name: "Quick actions" })
    changeValue(reopened, "Alpha")
    fireEvent.keyDown(reopened, { key: "Escape" })
    expect(document.activeElement).toBe(search)
    expect(requested("popup.search")).toEqual([])
    fireEvent.keyDown(search, { key: "k", ctrlKey: true })
    const again = await screen.findByRole("combobox", { name: "Quick actions" })
    changeValue(again, "Alpha")
    fireEvent.keyDown(again, { key: "Enter" })
    await waitFor(() =>
      expect(requested("popup.search")).toEqual([
        ["popup.search", expect.objectContaining({ query: "Alpha" })],
      ]),
    )
    expect(document.activeElement).toBe(search)
  })

  it("cancels a queued Enter when the user continues typing", async () => {
    const personal = vault("bw", "Personal", "ready", "Alpha")
    answerWith([personal])
    replyTo("popup.search", () => [personal])
    render(<Popup place={newListPlace()} />)
    const search = await screen.findByRole("searchbox")
    search.focus()
    changeValue(search, "Al")
    fireEvent.keyDown(search, { key: "Enter" })
    changeValue(search, "Alp")
    await screen.findByText("Alpha")
    expect(document.activeElement).toBe(search)
  })

  it("keeps the search and its query stable while viewing a locked provider", async () => {
    answerWith([appleVault("First"), vault("bw", "Work", "locked")])
    render(<Popup place={newListPlace()} />)
    const passwords = await screen.findByRole("tab", { name: "Passwords" })
    const search = screen.getByRole<HTMLInputElement>("searchbox")
    expect(search.placeholder).toBe("Search")
    expect(search.title).toBe("Search site logins or a website")
    fireEvent.click(passwords)
    changeValue(search, "First")
    fireEvent.click(screen.getByRole("tab", { name: "Bitwarden" }))
    expect(screen.getByRole("searchbox")).toBe(search)
    expect(search.disabled).toBe(true)
    expect(search.value).toBe("First")
    expect(screen.getByRole("tab", { name: "All" })).toBeTruthy()
    expect(queryButton("Clear search")).toBeNull()
    fireEvent.click(passwords)
    expect(search.disabled).toBe(false)
    expect(search.value).toBe("First")
  })

  it("keeps the focus on Sync while it runs and tells a screen reader it synced", async () => {
    answerWith([vault("bw", "Personal", "ready", "First")])
    const syncRequest = Promise.withResolvers<null>()
    replyTo("popup.syncAll", () => syncRequest.promise)
    render(
      <>
        <Popup place={newListPlace()} />
        <Announcer />
      </>,
    )
    const sync = await findButton("Sync vaults")
    const region = screen.getByRole("status")

    sync.focus()
    fireEvent.click(sync)
    await waitFor(() => expect(sync.getAttribute("aria-busy")).toBe("true"))
    expect(sync.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(sync)

    syncRequest.resolve(null)
    await within(region).findByText("Synced.")
    expect(document.activeElement).toBe(sync)
  })
})
