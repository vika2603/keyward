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
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  type BackgroundApi,
  VAULTS_CHANGED_KEY,
  type VaultView,
} from "@/background/api"
import { Announcer } from "@/components/keyward/announcer"
import { isRecord } from "@/lib/guards"
import { RequestError } from "@/lib/messaging"
import { announceCodeChange } from "@/lib/popup-session"
import type { LoginSummary } from "@/lib/providers/types"
import { App } from "./App"

type MenuState = BackgroundApi["menu.state"]["result"]

/** What the frame asks the background, and how the test answers. */
const overlay = vi.hoisted(() => ({
  fieldQuery: "",
  requests: [] as [string, unknown][],
  answer: (_type: string, _payload: unknown): unknown => null,
}))

vi.mock("@/components/keyward/overlay-frame", () => ({
  MENU_SETTLE_MS: 250,
  callOverlay: async (type: string, payload: unknown) => {
    overlay.requests.push([type, payload])
    return overlay.answer(type, payload)
  },
  onOverlayFocus: () => () => {},
  useClickGuard: () => (action: () => void) => action(),
  useFieldQuery: () => ({ value: overlay.fieldQuery, requested: true }),
  useReportHeight: () => {},
}))

/** A ready Bitwarden vault listing logins given as `[id, username, title]`. */
function vault(...logins: [string, string, string][]): VaultView {
  return {
    id: "bw",
    kind: "bitwarden",
    label: "Bitwarden",
    status: "ready",
    logins: logins.map(
      ([id, username, title]): LoginSummary => ({ id, username, title }),
    ),
  }
}

const SIX_LOGINS = vault(
  ["home", "test-user", "home assistant"],
  ["qnap", "test-user", "QNAP"],
  ["gitea", "test-user", "gitea"],
  ["admin", "admin", "QNAP admin"],
  ["backup", "backup", "QNAP backup"],
  ["guest", "guest", "QNAP guest"],
)

function showMenu(state: Partial<MenuState> & Pick<MenuState, "vaults">) {
  overlay.answer = (type) =>
    type === "menu.state"
      ? { host: "nas.example", kind: "login", ...state }
      : null
  render(<App />)
}

const filterBox = () => screen.findByPlaceholderText("Filter logins…")
const rowNames = () =>
  screen.getAllByRole("menuitem").map((row) => row.textContent ?? "")
const requested = (type: string) =>
  overlay.requests
    .filter(([each]) => each === type)
    .map(([, payload]) => payload)

beforeEach(() => {
  vi.spyOn(fakeBrowser.runtime.onConnect, "addListener").mockImplementation(
    () => {},
  )
  vi.spyOn(fakeBrowser.runtime.onConnect, "removeListener").mockImplementation(
    () => {},
  )
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
  overlay.fieldQuery = ""
  overlay.requests = []
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("inline menu", () => {
  it("applies a rule saved during the initial lookup before showing a suggestion", async () => {
    const pending = Promise.withResolvers<MenuState>()
    const common: MenuState = {
      host: "example.com",
      kind: "login",
      vaults: [],
      sitePassword: true,
    }
    overlay.answer = (type, payload) => {
      if (type !== "menu.state") return null
      if (isRecord(payload) && payload.part === "initial")
        return pending.promise
      return { ...common, suggestion: "NewSample123" }
    }
    render(<App />)
    await act(async () => {
      await fakeBrowser.storage.local.set({ generatorOptions: { length: 12 } })
    })
    await act(async () =>
      pending.resolve({ ...common, suggestion: "Sample1234" }),
    )
    await screen.findByRole("menuitem", { name: /Use a 12-character password/ })
    expect(requested("menu.state")).toEqual([
      { part: "initial" },
      { part: "suggestion" },
    ])
  })

  it("keeps refresh focused and ignores fills and rerolls until the new preview arrives", async () => {
    const fresh = Promise.withResolvers<{ suggestion: string }>()
    overlay.answer = (type) => {
      if (type === "menu.regenerateSuggestion") return fresh.promise
      if (type === "menu.state")
        return {
          host: "example.com",
          kind: "login",
          vaults: [],
          suggestion: "old-preview",
        }
      return null
    }
    render(<App />)
    const refresh = await screen.findByRole("menuitem", {
      name: "Generate another password",
    })
    const row = screen.getByRole("menuitem", { name: /Use a strong password/ })
    refresh.focus()
    fireEvent.click(refresh)
    expect(refresh.hasAttribute("disabled")).toBe(false)
    expect(document.activeElement).toBe(refresh)
    fireEvent.click(row)
    fireEvent.click(refresh)
    expect(requested("menu.regenerateSuggestion")).toHaveLength(1)
    expect(requested("menu.fillSuggestion")).toHaveLength(0)
    await act(async () => fresh.resolve({ suggestion: "new-preview" }))
    fireEvent.click(row)
    expect(requested("menu.fillSuggestion")).toHaveLength(1)
  })

  it("shows the suggestion before a slow vault and keeps a newly regenerated value", async () => {
    const accounts = Promise.withResolvers<MenuState>()
    const host = "github.com"
    overlay.answer = (type, payload) => {
      if (type === "menu.regenerateSuggestion")
        return { suggestion: "NewSample123", sitePassword: true }
      if (type !== "menu.state") return null
      if ((payload as { part: string }).part === "accounts")
        return accounts.promise
      return {
        host,
        kind: "login",
        vaults: [],
        suggestion: "Sample1234",
        sitePassword: true,
        pendingAccounts: true,
      }
    }
    render(<App />)
    const row = await screen.findByRole("menuitem", {
      name: /Use a 10-character password/,
    })
    expect(row.textContent).not.toContain("Sample1234")
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Generate another password" }),
    )
    await screen.findByRole("menuitem", { name: /Use a 12-character password/ })
    await act(async () =>
      accounts.resolve({
        host,
        kind: "login",
        vaults: [SIX_LOGINS],
      }),
    )
    const toggle = await screen.findByRole("menuitem", {
      name: "View saved logins",
      expanded: false,
    })
    expect(screen.queryByText("gitea")).toBeNull()
    fireEvent.click(toggle)
    await screen.findByText("gitea")
    const filter = await filterBox()
    expect(
      row.compareDocumentPosition(filter) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      screen.getByRole("menuitem", { name: /Use a 12-character password/ }),
    ).toBe(row)
  })

  it("refreshes the originating field after pairing without filling a login", async () => {
    const apple: VaultView = {
      id: "apple",
      kind: "apple",
      label: "Passwords",
      status: "locked",
      logins: [],
    }
    showMenu({ vaults: [apple] })
    fireEvent.click(await screen.findByRole("menuitem"))
    expect(requested("menu.connect")).toEqual([{ vaultId: "apple" }])
    const changed = (time: number) =>
      act(async () => {
        await fakeBrowser.storage.local.set({ [VAULTS_CHANGED_KEY]: time })
      })
    await changed(1)
    expect(requested("menu.focusField")).toEqual([])
    overlay.answer = (type) => {
      if (type !== "menu.state") return null
      return {
        host: "nas.example",
        kind: "login",
        vaults: [
          {
            ...apple,
            status: "ready",
            logins: [{ id: "one", username: "", title: "NAS" }],
          },
        ],
      } satisfies MenuState
    }
    await changed(2)
    expect(await screen.findByText("NAS")).toBeTruthy()
    expect(requested("menu.focusField")).toEqual([{}])
    expect(requested("menu.fill")).toEqual([])
    expect(requested("menu.close")).toEqual([])
    await changed(3)
    expect(requested("menu.state")).toHaveLength(3)
  })

  it("says that a just paired vault is loading while its logins are slow to arrive", async () => {
    const apple: VaultView = {
      id: "apple",
      kind: "apple",
      label: "Passwords",
      status: "locked",
      logins: [],
    }
    showMenu({ vaults: [apple] })
    fireEvent.click(await screen.findByRole("menuitem"))
    const listed = Promise.withResolvers<MenuState>()
    overlay.answer = (type) => (type === "menu.state" ? listed.promise : null)
    await act(async () => {
      await fakeBrowser.storage.local.set({ [VAULTS_CHANGED_KEY]: 1 })
    })
    await screen.findByText("Loading…")
    await act(async () =>
      listed.resolve({
        host: "nas.example",
        kind: "code",
        vaults: [
          {
            ...apple,
            status: "ready",
            logins: [{ id: "one", username: "alex", title: "NAS" }],
          },
        ],
      }),
    )
    expect(await screen.findByText("alex")).toBeTruthy()
    expect(screen.queryByText("Loading…")).toBeNull()
  })

  it.each(["code", "login"] as const)(
    "refreshes only an open code menu on a code change (%s)",
    async (kind) => {
      const accounts = (name: string): VaultView => ({
        ...vault(["sample", name, "Example"]),
        id: "apple",
        kind: "apple",
      })
      showMenu({ kind, vaults: [accounts("first-user")] })
      await screen.findByRole("menuitem", { name: /first-user/ })
      overlay.answer = () => ({
        host: "nas.example",
        kind,
        vaults: [accounts("second-user")],
      })
      await act(async () => announceCodeChange())
      if (kind === "code") {
        await screen.findByRole("menuitem", { name: /second-user/ })
        expect(screen.queryByText("first-user")).toBeNull()
      } else expect(requested("menu.state")).toHaveLength(1)
      expect(requested("menu.fill")).toHaveLength(0)
    },
  )

  it("says that a chosen code is on its way when it takes a moment", async () => {
    const filled = Promise.withResolvers<null>()
    showMenu({ kind: "code", vaults: [vault(["nas", "test-user", "NAS"])] })
    const row = await screen.findByRole("menuitem")
    const state = overlay.answer
    overlay.answer = (type, payload) =>
      type === "menu.fill" ? filled.promise : state(type, payload)
    fireEvent.click(row)
    expect(screen.queryByText("Getting the code…")).toBeNull()
    await screen.findByText("Getting the code…")
    fireEvent.click(row)
    expect(requested("menu.fill")).toHaveLength(1)
    await act(async () => filled.resolve(null))
    expect(screen.queryByText("Getting the code…")).toBeNull()
  })

  it("keeps the rows readable while clicks are blocked and explains only a lasting block", async () => {
    vi.useFakeTimers()
    try {
      // The mocked guard never reports the frame as settled.
      showMenu({ vaults: [vault(["home", "test-user", "home assistant"])] })
      await act(() => vi.advanceTimersByTimeAsync(100))
      const shield = document.querySelector(
        '[aria-busy="true"] > [aria-hidden="true"]',
      )
      if (!shield) throw new Error("The menu has no click shield")
      fireEvent.click(shield)
      expect(screen.queryByRole("alert")).toBeNull()
      await act(() => vi.advanceTimersByTimeAsync(2000))
      expect(shield.textContent).toBe("")
      expect(screen.getByText("test-user")).toBeTruthy()
      expect(screen.queryByRole("alert")).toBeNull()
      fireEvent.click(shield)
      expect(screen.getByRole("alert").textContent).toContain("fully visible")
      expect(requested("menu.fill")).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it("returns to the password field only after the selected Bitwarden account unlocks", async () => {
    const other = vault(["personal", "alex", "Personal"])
    const work: VaultView = {
      ...vault(),
      id: "work",
      keepsPageLogins: true,
      status: "locked",
      label: "Work",
    }
    showMenu({ vaults: [other, work] })
    fireEvent.click(
      await screen.findByRole("menuitem", { name: /Unlock Bitwarden/ }),
    )
    expect(requested("menu.connect")).toEqual([{ vaultId: "work" }])
    const changed = (time: number) =>
      act(async () => {
        await fakeBrowser.storage.local.set({ [VAULTS_CHANGED_KEY]: time })
      })
    await changed(1)
    expect(requested("menu.focusField")).toEqual([])
    work.status = "ready"
    work.logins = [{ id: "team", username: "colleague", title: "Team" }]
    await changed(2)
    expect(await screen.findByText("colleague")).toBeTruthy()
    // The sync after the unlock brings a login added on another device.
    work.logins = [
      ...work.logins,
      { id: "new", username: "newcomer", title: "Team" },
    ]
    await changed(3)
    expect(await screen.findByText("newcomer")).toBeTruthy()
    expect(requested("menu.focusField")).toEqual([{}])
    expect(requested("menu.fill")).toEqual([])
  })

  it("keeps the filter out of the rows' scroll area, so it stays in view in a long list", async () => {
    showMenu({ vaults: [SIX_LOGINS] })
    const filter = await filterBox()
    const viewport = document.querySelector(
      '[data-slot="scroll-area-viewport"]',
    )
    expect(viewport).not.toBeNull()
    expect(viewport?.contains(filter)).toBe(false)
    const rows = screen.getAllByRole("menuitem")
    expect(rows).toHaveLength(6)
    for (const row of rows) expect(viewport?.contains(row)).toBe(true)
  })

  it("keeps the filter out of the menu its rows form", async () => {
    showMenu({ vaults: [SIX_LOGINS] })
    const filter = await filterBox()
    expect(screen.getByRole("menu").contains(filter)).toBe(false)
  })

  it("moves through the suggested password, its regenerate button and the logins with the arrow keys", async () => {
    showMenu({
      vaults: [vault(["home", "test-user", "home assistant"])],
      suggestion: "Generated-Secret-1",
    })
    const suggestion = await screen.findByRole("menuitem", {
      name: /Use a strong password/,
    })
    suggestion.focus()
    fireEvent.keyDown(window, { key: "ArrowDown" })
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Generate another password" }),
    )
    fireEvent.keyDown(window, { key: "ArrowDown" })
    const toggle = screen.getByRole("menuitem", {
      name: "View saved logins",
      expanded: false,
    })
    expect(document.activeElement).toBe(toggle)
    fireEvent.click(toggle)
    fireEvent.keyDown(window, { key: "ArrowDown" })
    expect(document.activeElement?.textContent).toContain("home assistant")
    fireEvent.click(toggle)
    expect(screen.queryByText("home assistant")).toBeNull()
  })

  it("leads with each server in the expanded saved logins", async () => {
    const email = "someone@example.test"
    const servers = ["north.example.test", "south.example.test"]
    showMenu({
      suggestion: "FreshSample",
      vaults: servers.map((server) => ({
        ...vault([server, email, server]),
        id: server,
        label: `${email} · ${server}`,
        labelLines: [email, server],
      })),
    })
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "View saved logins" }),
    )
    for (const server of servers)
      expect(
        screen.getByRole("heading", { name: `${server} · ${email}` }),
      ).toBeTruthy()
  })

  it("only offers a new password on a filled form", async () => {
    showMenu({
      vaults: [],
      suggestion: "Previous",
      unfilledPreview: false,
      regenerateOnly: true,
    })
    await screen.findByRole("menuitem", { name: "Generate a new password" })
    expect(screen.getAllByRole("menuitem")).toHaveLength(1)
    expect(document.body.textContent).not.toContain("Fill same password")
    expect(document.body.textContent).not.toContain("Previous")
  })
  it("offers the already filled password without exposing it again", async () => {
    showMenu({
      vaults: [],
      suggestion: "AlreadyFilled",
      unfilledPreview: false,
      sitePassword: true,
    })
    const reuse = await screen.findByRole("menuitem", {
      name: "Fill same password",
    })
    expect(document.body.textContent).not.toContain("AlreadyFilled")
    expect(screen.queryByText("View saved logins")).toBeNull()
    fireEvent.click(reuse)
    expect(requested("menu.fillSuggestion")).toEqual([{}])
  })

  it("closes on Tab or Shift+Tab from a row and hands the focus back to the field", async () => {
    showMenu({
      vaults: [vault(["home", "test-user", "home assistant"])],
      suggestion: "Generated-Secret-1",
    })
    const rows = await screen.findAllByRole("menuitem")
    for (const row of rows) expect(row.tabIndex).toBe(-1)
    rows[1]?.focus()
    const tab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true })
    window.dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(true)
    rows[2]?.focus()
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true })
    expect(requested("menu.close")).toEqual([
      { focusField: true },
      { focusField: true },
    ])
  })

  it("leaves Tab to the confirmation before filling an unencrypted page", async () => {
    showMenu({ vaults: [vault(["home", "test-user", "home assistant"])] })
    overlay.answer = (type) => {
      if (type === "menu.fill")
        throw new RequestError("Unencrypted", "insecureHttp")
      return null
    }
    fireEvent.click(await screen.findByRole("menuitem"))
    const cancel = await screen.findByRole("button", { name: "Cancel" })
    cancel.focus()
    fireEvent.keyDown(window, { key: "Tab" })
    expect(requested("menu.close")).toEqual([])
  })

  it("focuses Cancel in the confirmation before filling an unencrypted page, and the login's row after it", async () => {
    showMenu({
      vaults: [
        vault(
          ["home", "test-user", "home assistant"],
          ["qnap", "test-user", "QNAP"],
        ),
      ],
    })
    overlay.answer = (type) => {
      if (type === "menu.fill")
        throw new RequestError("Unencrypted", "insecureHttp")
      return null
    }
    const [, qnap] = await screen.findAllByRole("menuitem")
    if (!qnap) throw new Error("The menu lists no second row")
    qnap.focus()
    fireEvent.click(qnap)
    await screen.findByRole("alertdialog", {
      name: "Unencrypted HTTP page",
      description: "This login is saved for HTTPS, but nas.example uses HTTP.",
    })
    const cancel = screen.getByRole("button", { name: "Cancel" })
    await waitFor(() => expect(document.activeElement).toBe(cancel))

    fireEvent.click(cancel)
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain("QNAP"),
    )
  })

  it("moves to the first and last row on Home and End", async () => {
    showMenu({ vaults: [SIX_LOGINS] })
    const rows = await screen.findAllByRole("menuitem")
    rows[2]?.focus()
    fireEvent.keyDown(window, { key: "End" })
    expect(document.activeElement).toBe(rows[5])
    fireEvent.keyDown(window, { key: "Home" })
    expect(document.activeElement).toBe(rows[0])
  })

  describe("for a screen reader", () => {
    function showMenuWithAnnouncer(state: Partial<MenuState>) {
      overlay.answer = (type) =>
        type === "menu.state"
          ? { host: "nas.example", kind: "login", vaults: [], ...state }
          : null
      render(
        <>
          <Announcer />
          <App />
        </>,
      )
      return screen.getByRole("status")
    }

    it("says how many logins the menu lists once they show", async () => {
      const status = showMenuWithAnnouncer({ vaults: [SIX_LOGINS] })
      await waitFor(() =>
        expect(status.textContent).toBe("6 logins for nas.example."),
      )
    })

    it("says again how many logins show once the filter settles, or that none matches", async () => {
      const status = showMenuWithAnnouncer({ vaults: [SIX_LOGINS] })
      await waitFor(() =>
        expect(status.textContent).toBe("6 logins for nas.example."),
      )
      const filter = await filterBox()
      fireEvent.change(filter, { target: { value: "gitea" } })
      await waitFor(() =>
        expect(status.textContent).toBe("1 login for nas.example."),
      )
      fireEvent.change(filter, { target: { value: "nothing like it" } })
      await waitFor(() =>
        expect(status.textContent).toBe("No matching logins."),
      )
    })

    it("says the status once when the menu opens on what the user is typing into the field", async () => {
      let resolveState = (_state: MenuState) => {}
      overlay.answer = (type) =>
        type === "menu.state"
          ? new Promise<MenuState>((resolve) => {
              resolveState = resolve
            })
          : null
      const menu = () => (
        <>
          <Announcer />
          <App />
        </>
      )
      const { rerender } = render(menu())
      const announced: string[] = []
      new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.addedNodes)
            announced.push(node.textContent ?? "")
      }).observe(screen.getByRole("status"), { childList: true })
      // The menu shows placeholder rows before the field's text arrives with the session token, and
      // the logins come after it; the user types on meanwhile.
      await screen.findByRole("menu")
      overlay.fieldQuery = "a"
      act(() =>
        resolveState({
          host: "nas.example",
          kind: "login",
          vaults: [SIX_LOGINS],
        }),
      )
      await screen.findAllByRole("menuitem")
      overlay.fieldQuery = "ad"
      rerender(menu())
      await waitFor(() =>
        expect(announced).toEqual(["1 login for nas.example."]),
      )
      await new Promise((resolve) => setTimeout(resolve, 700))
      expect(announced).toEqual(["1 login for nas.example."])
    })

    it("says the site has no logins", async () => {
      const status = showMenuWithAnnouncer({ vaults: [vault()] })
      await waitFor(() =>
        expect(status.textContent).toBe("No logins for nas.example."),
      )
    })

    it("gives the reason a vault failed to load in the user's words, never the error's own text", async () => {
      const failed: VaultView = {
        ...vault(["home", "test-user", "home assistant"]),
        error: "Failed to fetch",
      }
      showMenu({ vaults: [{ ...failed, errorCode: "network" }] })
      expect(
        await screen.findByRole("group", {
          description: "Can't reach the server.",
        }),
      ).toBeTruthy()
      expect(document.body.innerHTML).not.toContain("Failed to fetch")
      cleanup()

      showMenu({ vaults: [{ ...failed, errorCode: "bitwarden.auth" }] })
      expect(
        await screen.findByRole("group", { description: "Couldn't load" }),
      ).toBeTruthy()
      expect(document.body.innerHTML).not.toContain("Failed to fetch")
    })
  })

  it("distinguishes same-name logins by saved host without repeating a site title", async () => {
    const work = vault()
    work.logins = [
      { id: "a", username: "alex", host: "a.example.com", title: "Work" },
      { id: "b", username: "alex", host: "b.example.com", title: "Work" },
      { id: "c", username: "alex", host: "example.com", title: "Example.com" },
    ]
    showMenu({ host: "example.com", vaults: [work] })
    const rows = await screen.findAllByRole("menuitem")
    expect(screen.getByText("A").getAttribute("aria-hidden")).toBe("true")
    expect(screen.getByText("B").getAttribute("aria-hidden")).toBe("true")
    expect(rows[0]?.textContent).toContain("a.example.com")
    expect(rows[1]?.textContent).toContain("b.example.com")
    expect(screen.getAllByText("Work")).toHaveLength(2)
    expect(rows[2]?.textContent?.match(/example\.com/gi)).toHaveLength(1)
  })

  it("shows only one last-used badge on the current login", async () => {
    const used = vault(["qnap", "test-user", "QNAP"])
    used.logins.unshift({
      id: "home",
      username: "test-user",
      title: "home assistant",
      recent: true,
    })
    showMenu({ vaults: [used] })
    const [first, second] = await screen.findAllByRole("menuitem")
    expect(first?.textContent).toContain("home assistant")
    expect(first?.textContent).not.toContain("Last used")
    expect(first?.querySelector('[title="Last used"]')).toBeTruthy()
    expect(second?.querySelector('[title="Last used"]')).toBeNull()
  })

  it("narrows the rows to the filter and says when nothing matches", async () => {
    showMenu({ vaults: [SIX_LOGINS] })
    const filter = await filterBox()
    fireEvent.change(filter, { target: { value: "gitea" } })
    expect(rowNames()).toEqual([expect.stringContaining("gitea")])
    fireEvent.change(filter, { target: { value: "nothing like it" } })
    expect(screen.queryAllByRole("menuitem")).toHaveLength(0)
    expect(screen.getByText("No matching logins.")).toBeTruthy()
  })

  it("clears the filter on Escape without closing the menu", async () => {
    showMenu({ vaults: [SIX_LOGINS] })
    const filter = await filterBox()
    fireEvent.change(filter, { target: { value: "gitea" } })
    fireEvent.keyDown(filter, { key: "Escape" })
    expect(filter).toHaveProperty("value", "")
    expect(screen.getAllByRole("menuitem")).toHaveLength(6)
    expect(requested("menu.close")).toEqual([])
  })

  it("opens a matching saved login from a new password menu without filling it", async () => {
    showMenu({ vaults: [SIX_LOGINS], suggestion: "Generated-Secret-1" })
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "View saved logins" }),
    )
    const filter = await filterBox()
    filter.focus()
    fireEvent.change(filter, { target: { value: "missing" } })
    fireEvent.keyDown(filter, { key: "Enter" })
    expect(requested("menu.fillSuggestion")).toEqual([])
    expect(requested("menu.fill")).toEqual([])
    fireEvent.change(filter, { target: { value: "admin" } })
    fireEvent.keyDown(filter, { key: "ArrowDown" })
    expect(document.activeElement?.getAttribute("data-login-id")).toBe("admin")
    filter.focus()
    fireEvent.keyDown(filter, { key: "Enter" })
    expect(requested("menu.fill")).toEqual([])
    expect(requested("menu.viewLogin")).toEqual([
      { vaultId: "bw", loginId: "admin" },
    ])
  })

  it("goes from the filter to the likeliest login while it matches, else to the first match", async () => {
    // Two accounts list the item they share under one ID.
    const accounts = ["first", "second"].map((id) => ({ ...SIX_LOGINS, id }))
    showMenu({
      vaults: accounts,
      likeliest: { vaultId: "second", loginId: "gitea" },
    })
    const filter = await filterBox()
    fireEvent.change(filter, { target: { value: "admin" } })
    fireEvent.keyDown(filter, { key: "ArrowDown" })
    expect(document.activeElement).toHaveProperty("dataset", {
      vaultId: "first",
      loginId: "admin",
    })
    fireEvent.change(filter, { target: { value: "" } })
    fireEvent.keyDown(filter, { key: "Enter" })
    expect(requested("menu.fill")).toMatchObject([
      { vaultId: "second", loginId: "gitea" },
    ])
  })

  it("fills the first row on Enter, but not while an input method composes text", async () => {
    showMenu({ vaults: [SIX_LOGINS] })
    const filter = await filterBox()
    fireEvent.change(filter, { target: { value: "admin" } })
    fireEvent.keyDown(filter, { key: "Enter", isComposing: true })
    expect(requested("menu.fill")).toEqual([])
    fireEvent.keyDown(filter, { key: "Enter" })
    expect(requested("menu.fill")).toEqual([
      { vaultId: "bw", loginId: "admin" },
    ])
  })

  it("lists the usernames matching what the field holds, without its own filter", async () => {
    overlay.fieldQuery = "test"
    showMenu({ vaults: [SIX_LOGINS] })
    await waitFor(() => expect(screen.getAllByRole("menuitem")).toHaveLength(3))
    expect(screen.queryByPlaceholderText("Filter logins…")).toBeNull()
  })

  it("asks before filling a login on an unencrypted page, then fills on confirmation", async () => {
    showMenu({ vaults: [vault(["home", "test-user", "home assistant"])] })
    overlay.answer = (type, payload) => {
      if (type !== "menu.fill") return null
      const confirmed =
        typeof payload === "object" &&
        payload !== null &&
        "confirmInsecure" in payload
      if (!confirmed) throw new RequestError("Unencrypted", "insecureHttp")
      return null
    }
    fireEvent.click(await screen.findByRole("menuitem"))
    fireEvent.click(await screen.findByRole("button", { name: "Fill anyway" }))
    await waitFor(() =>
      expect(requested("menu.fill")).toEqual([
        { vaultId: "bw", loginId: "home" },
        { vaultId: "bw", loginId: "home", confirmInsecure: true },
      ]),
    )
  })

  describe("while Passwords is read", () => {
    const passwords: VaultView = {
      id: "apple",
      kind: "apple",
      label: "Passwords",
      status: "ready",
      logins: [
        { id: "test-user", username: "test-user", title: "nas.example" },
      ],
    }
    const TOUCH_ID_HINT = "Confirm with Touch ID or your Mac password."

    /** Shows the menu of a field of `kind` and picks the login, whose fill then waits for the background. */
    async function pickLogin(kind: MenuState["kind"]): Promise<void> {
      showMenu({ vaults: [passwords], kind })
      const row = await screen.findByRole("menuitem")
      overlay.answer = (type) =>
        type === "menu.fill" ? new Promise(() => {}) : null
      fireEvent.click(row)
      await waitFor(() => expect(requested("menu.fill")).toHaveLength(1))
    }

    it("says to confirm with Touch ID while a code is read", async () => {
      await pickLogin("code")
      expect(await screen.findByText(TOUCH_ID_HINT)).toBeTruthy()
    })

    it("says nothing of Touch ID for a login, whose user name closes the menu before it is asked for", async () => {
      await pickLogin("login")
      expect(screen.queryByText(TOUCH_ID_HINT)).toBeNull()
      expect(screen.getByRole("menuitem")).toHaveProperty("disabled", true)
    })

    describe("for a code that waits for Touch ID", () => {
      const PICKED_AT = 50_000

      it("keeps the rows active, so a login picked again is asked for again", async () => {
        const now = vi.spyOn(Date, "now").mockReturnValue(PICKED_AT)
        await pickLogin("code")
        const row = screen.getByRole("menuitem")
        expect(row).toHaveProperty("disabled", false)

        // A click right after the first is a double click, which asks nothing.
        now.mockReturnValue(PICKED_AT + 300)
        fireEvent.click(row)
        // A later one asks again, as after a prompt the user dismissed.
        now.mockReturnValue(PICKED_AT + 3000)
        fireEvent.click(row)
        await waitFor(() => expect(requested("menu.fill")).toHaveLength(2))
      })

      it("goes on waiting when the fill a newer pick replaced ends", async () => {
        const now = vi.spyOn(Date, "now").mockReturnValue(PICKED_AT)
        showMenu({ vaults: [passwords], kind: "code" })
        const row = await screen.findByRole("menuitem")
        const replaced: ((error: Error) => void)[] = []
        overlay.answer = (type) =>
          type === "menu.fill"
            ? new Promise((_resolve, reject) => {
                replaced.push(reject)
              })
            : null
        fireEvent.click(row)
        await waitFor(() => expect(replaced).toHaveLength(1))
        now.mockReturnValue(PICKED_AT + 3000)
        fireEvent.click(row)
        await waitFor(() => expect(replaced).toHaveLength(2))

        await act(async () => {
          replaced[0]?.(new RequestError("Replaced", "cancelled"))
        })
        expect(screen.queryByText(TOUCH_ID_HINT)).not.toBeNull()
        expect(screen.queryByRole("alert")).toBeNull()
      })
    })
  })

  it("holds the rows while a login that needs no Touch ID is filled", async () => {
    showMenu({ vaults: [vault(["home", "test-user", "home assistant"])] })
    const row = await screen.findByRole("menuitem")
    overlay.answer = (type) =>
      type === "menu.fill" ? new Promise(() => {}) : null
    fireEvent.click(row)
    await waitFor(() => expect(row).toHaveProperty("disabled", true))
  })
})
