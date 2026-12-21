import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { updateSettings } from "@/lib/settings"
import type { VaultView } from "./api"
import {
  fillLogin,
  fillNewPassword,
  fillOneField,
  passwordForFrame,
} from "./autofill"
import { copyText } from "./clipboard"
import { LoginMenus } from "./login-menus"
import { takeRequestedView } from "./popup-window"
import { rememberUsername } from "./recent-usernames"
import { isPaused } from "./site-pause"
import {
  accountVault,
  fakeContextMenus,
  fakeProviders,
  pageModule,
} from "./test-support"

vi.mock("./page", async () => (await import("./test-support")).pageModule)

vi.mock("./autofill", () => ({
  fillLogin: vi.fn(),
  fillOneField: vi.fn(),
  fillNewPassword: vi.fn(),
  passwordForFrame: vi.fn(() => Promise.resolve("generated-for-the-field")),
}))
vi.mock("./clipboard", () => ({ copyText: vi.fn() }))

const TAB = 4
const PAGE_URL = "https://example.com/login"
const tab = { id: TAB, url: PAGE_URL }
const credential = { username: "someone", password: "{{SECRET_kctwy60h}}" }
const someone = {
  id: "item-1",
  username: "someone",
  title: "example.com",
  hasCode: true,
}
const shared = { id: "item-2", username: "", title: "Shared account" }

let contextMenus: ReturnType<typeof fakeContextMenus>

beforeEach(() => {
  fakeBrowser.reset()
  vi.clearAllMocks()
  contextMenus = fakeContextMenus()
})

/** The login's menu, found by the line it shows. */
function loginMenu(title: string) {
  return contextMenus.created.find(
    (item) => item.parentId === undefined && item.title === title,
  )
}

/** The ID of an action in a login's submenu. */
function id(action: string, title: string): string {
  const login = loginMenu(title)
  return (
    contextMenus.created.find(
      (item) =>
        item.parentId === login?.id &&
        item.id.startsWith(`loginMenus.${action}.`),
    )?.id ?? ""
  )
}

/** The keys of storage.local that change from now on. */
function localChanges(): string[] {
  const changed: string[] = []
  fakeBrowser.storage.local.onChanged.addListener((changes) => {
    changed.push(...Object.keys(changes))
  })
  return changed
}

function setUp() {
  const { providers, calls } = fakeProviders([
    { info: accountVault, credential, logins: [someone, shared] },
  ])
  const vaults: VaultView[] = [{ ...accountVault, logins: [someone, shared] }]
  return { menus: new LoginMenus(providers), calls, vaults }
}

describe("LoginMenus", () => {
  it("routes a single-field command to the exact frame and replaces choices with resume on pause", async () => {
    const { menus, vaults } = setUp()
    await menus.show(vaults, tab)
    contextMenus.click(
      { menuItemId: id("fillField", "someone"), frameId: 3 },
      tab,
    )
    await vi.waitFor(() =>
      expect(fillOneField).toHaveBeenCalledWith(
        expect.anything(),
        TAB,
        3,
        accountVault.id,
        someone.id,
      ),
    )
    contextMenus.click({ menuItemId: "loginMenus.pause.tab", frameId: 0 }, tab)
    await vi.waitFor(async () =>
      expect(await isPaused(TAB, "example.com")).toBe(true),
    )
    contextMenus.created.length = 0
    await menus.show(vaults, tab)
    expect(loginMenu("someone")).toBeUndefined()
    expect(loginMenu("Resume Keyward on This Site")).toBeDefined()
    contextMenus.click(
      { menuItemId: "loginMenus.pause.resume", frameId: 0 },
      tab,
    )
    await vi.waitFor(async () =>
      expect(await isPaused(TAB, "example.com")).toBe(false),
    )
  })

  it("lists each login once under its vault's heading, with only the actions it has", async () => {
    const { menus, vaults } = setUp()
    await menus.show(vaults, tab)
    const topLevel = contextMenus.created
      .filter((item) => item.parentId === undefined)
      .map((item) => (item.type === "separator" ? "---" : item.title))
    expect(topLevel).toEqual([
      "Bitwarden",
      "someone",
      "Shared account",
      "---",
      "Search Logins…",
      "---",
      "Generate Password and Fill",
      "Generate Password and Copy",
      "Set Field Type",
      "More",
    ])
    expect(contextMenus.created[0]?.enabled).toBe(false)
    const actions = (title: string) =>
      contextMenus.created
        .filter((item) => item.parentId === loginMenu(title)?.id)
        .map((item) =>
          item.type === "separator" ? "---" : item.id.split(".")[1],
        )
    expect(actions("someone")).toEqual([
      "fill",
      "fillField",
      "---",
      "copyUsername",
      "copyPassword",
      "copyCode",
      "---",
      "detail",
      "edit",
      "pin",
    ])
    expect(actions("Shared account")).toEqual([
      "fill",
      "fillField",
      "---",
      "copyPassword",
      "---",
      "detail",
      "edit",
      "pin",
    ])
    expect(contextMenus.created.at(-1)?.id).toBe("loginMenus.copyIdentifier")
  })

  it("puts each vault's logins under its own heading, and removes the earlier menus first", async () => {
    const apple: VaultView = {
      id: "apple",
      kind: "apple",
      label: "Apple Passwords",
      status: "ready",
      logins: [{ id: "a-1", username: "someone", title: "example.com" }],
    }
    const { menus, vaults } = setUp()
    await menus.show(vaults, tab)
    const earlier = contextMenus.created
      .filter((item) => item.parentId === undefined)
      .map((item) => item.id)
    contextMenus.created.length = 0
    await menus.show([apple, ...vaults], tab)
    expect(
      contextMenus.created
        .filter((item) => item.parentId === undefined)
        .map((item) => (item.type === "separator" ? "---" : item.title))
        .slice(0, 5),
    ).toEqual(["Passwords", "someone", "---", "Bitwarden", "someone"])
    const removed = vi
      .mocked(fakeBrowser.contextMenus.remove)
      .mock.calls.map(([menuId]) => menuId)
    expect(removed).toEqual(expect.arrayContaining(earlier))
  })

  it("leaves the menus as they are while they would list the same, also in a worker started again", async () => {
    const { menus, vaults } = setUp()
    await menus.show(vaults, tab)
    const copyUsername = id("copyUsername", "someone")
    contextMenus.created.length = 0
    vi.mocked(fakeBrowser.contextMenus.remove).mockClear()
    const changed = localChanges()

    const nextStep = { id: TAB, url: `${PAGE_URL}?step=2` }
    await menus.show(vaults, nextStep)
    await setUp().menus.show(vaults, nextStep)
    expect(contextMenus.created).toEqual([])
    expect(fakeBrowser.contextMenus.remove).not.toHaveBeenCalled()
    expect(changed).toEqual([])

    contextMenus.click({ menuItemId: copyUsername, frameId: 0 }, nextStep)
    await vi.waitFor(() =>
      expect(copyText).toHaveBeenCalledWith("someone", false),
    )
  })

  it("leaves the menus without logins as they are on another page", async () => {
    const { menus } = setUp()
    await menus.show([], tab)
    contextMenus.created.length = 0
    await setUp().menus.show([], { id: TAB + 1, url: "https://other.example/" })
    expect(contextMenus.created).toEqual([])
  })

  it("makes the menus again for a renamed vault, another language or another page", async () => {
    const { menus, vaults } = setUp()
    await menus.show(vaults, tab)
    const renamed: VaultView[] = [
      { ...accountVault, label: "Work", logins: [someone, shared] },
    ]
    contextMenus.created.length = 0
    await menus.show(renamed, tab)
    expect(contextMenus.created[0]?.title).toBe("Bitwarden · Work")

    contextMenus.created.length = 0
    await updateSettings({ language: "zh-CN" })
    await menus.show(renamed, tab)
    const fill = contextMenus.created.find((item) =>
      item.id.startsWith("loginMenus.fill."),
    )
    expect(fill?.title).toBe("填充登录")

    contextMenus.created.length = 0
    await menus.show(renamed, { id: TAB, url: "https://login.example.com/" })
    expect(loginMenu("example.com · someone")).toBeDefined()
  })

  it("stores the top-level menus only when it made others", async () => {
    const { menus } = setUp()
    await menus.show([], tab)
    await updateSettings({ language: "zh-CN" })
    const changed = localChanges()
    contextMenus.created.length = 0

    await menus.show([], tab)
    expect(contextMenus.created.map((item) => item.title)).toContain(
      "生成密码并复制",
    )
    expect(changed).toEqual([])
  })

  it("removes the menus of the browser session before, whose storage.session is gone", async () => {
    const { menus, vaults } = setUp()
    await menus.show(vaults, tab)
    const earlier = contextMenus.created
      .filter((item) => item.parentId === undefined)
      .map((item) => item.id)
    await fakeBrowser.storage.session.clear()
    vi.mocked(fakeBrowser.contextMenus.remove).mockClear()
    await setUp().menus.show(vaults, tab)
    const removed = vi
      .mocked(fakeBrowser.contextMenus.remove)
      .mock.calls.map(([menuId]) => menuId)
    expect(removed).toEqual(expect.arrayContaining(earlier))
  })

  it("fills into the frame that was right-clicked, and copies a password as a secret", async () => {
    const { menus, vaults, calls } = setUp()
    await menus.show(vaults, tab)
    contextMenus.click(
      { menuItemId: id("fill", "Shared account"), frameId: 2 },
      tab,
    )
    contextMenus.click(
      { menuItemId: id("copyPassword", "someone"), frameId: 0 },
      tab,
    )
    // The listener starts the work without waiting for it.
    await vi.waitFor(() => {
      expect(fillLogin).toHaveBeenCalledWith(
        expect.anything(),
        TAB,
        2,
        accountVault.id,
        "item-2",
      )
      expect(copyText).toHaveBeenCalledWith(credential.password, true)
    })
    // The password is read for the clicked page, so the provider checks the login belongs to it.
    expect(calls.credential.mock.calls[0]?.[2]).toEqual(new URL(PAGE_URL))
  })

  it("leaves the clipboard as it is for a login without a password", async () => {
    const { providers, calls } = fakeProviders([
      {
        info: accountVault,
        credential: { username: "someone", password: "" },
        logins: [someone],
      },
    ])
    const menus = new LoginMenus(providers)
    await menus.show([{ ...accountVault, logins: [someone] }], tab)
    contextMenus.click(
      { menuItemId: id("copyPassword", "someone"), frameId: 0 },
      tab,
    )
    await vi.waitFor(() => expect(calls.credential).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(copyText).not.toHaveBeenCalled()
  })

  it("fills a generated password into the right-clicked field's frame, offered only on fields", async () => {
    const { menus } = setUp()
    await menus.show([], tab)
    const generateFill = contextMenus.created.find(
      (item) => item.id === "loginMenus.generateFill",
    )
    expect(generateFill?.contexts).toEqual(["editable"])
    vi.mocked(fillNewPassword).mockResolvedValueOnce(true)
    contextMenus.click(
      { menuItemId: "loginMenus.generateFill", frameId: 2 },
      tab,
    )
    // The password is made for the frame's field, within what the field and its site allow.
    await vi.waitFor(() =>
      expect(fillNewPassword).toHaveBeenCalledWith(
        TAB,
        2,
        "generated-for-the-field",
      ),
    )
    expect(passwordForFrame).toHaveBeenCalledWith(TAB, 2)
    expect(copyText).not.toHaveBeenCalled()
  })

  it("copies the generated password when the page has no field for it, or filling fails", async () => {
    const { menus } = setUp()
    await menus.show([], tab)
    vi.mocked(fillNewPassword).mockResolvedValueOnce(false)
    contextMenus.click(
      { menuItemId: "loginMenus.generateFill", frameId: 0 },
      tab,
    )
    await vi.waitFor(() => expect(copyText).toHaveBeenCalledTimes(1))
    const unfilled = vi.mocked(fillNewPassword).mock.calls[0]?.[2]
    expect(copyText).toHaveBeenLastCalledWith(unfilled, true)
    vi.mocked(fillNewPassword).mockRejectedValueOnce(new Error("turned off"))
    contextMenus.click(
      { menuItemId: "loginMenus.generateFill", frameId: 0 },
      tab,
    )
    await vi.waitFor(() => expect(copyText).toHaveBeenCalledTimes(2))
    expect(copyText).toHaveBeenLastCalledWith(
      vi.mocked(fillNewPassword).mock.calls[1]?.[2],
      true,
    )
  })

  it("ignores clicks on another tab or page, and on menus from an earlier listing", async () => {
    const { menus, vaults } = setUp()
    await menus.show(vaults, tab)
    const earlier = id("copyPassword", "someone")
    contextMenus.click(
      { menuItemId: earlier, frameId: 0 },
      { id: TAB + 1, url: PAGE_URL },
    )
    contextMenus.click(
      { menuItemId: earlier, frameId: 0 },
      { id: TAB, url: "https://other.example/" },
    )
    contextMenus.created.length = 0
    await menus.show([{ ...accountVault, logins: [shared, someone] }], tab)
    contextMenus.click({ menuItemId: earlier, frameId: 0 }, tab)
    contextMenus.click(
      { menuItemId: id("copyUsername", "someone"), frameId: 0 },
      tab,
    )
    await vi.waitFor(() =>
      expect(copyText).toHaveBeenCalledWith("someone", false),
    )
    expect(copyText).toHaveBeenCalledTimes(1)
  })

  it("finds the clicked login after the service worker started again", async () => {
    const { menus, vaults } = setUp()
    await menus.show(vaults, tab)
    // A new worker has the stored entries but none of the earlier one's memory.
    const { providers } = fakeProviders([{ info: accountVault, credential }])
    new LoginMenus(providers)
    contextMenus.click(
      { menuItemId: id("copyUsername", "someone"), frameId: 0 },
      tab,
    )
    await vi.waitFor(() =>
      expect(copyText).toHaveBeenCalledWith("someone", false),
    )
  })

  it("keeps tools without vaults, and nothing when turned off", async () => {
    const { menus } = setUp()
    await menus.show([], tab)
    expect(contextMenus.created.map((item) => item.id)).toEqual([
      "loginMenus.generateFill",
      "loginMenus.generate",
      "loginMenus.more",
      "loginMenus.generator",
      "loginMenus.site",
      "loginMenus.copyIdentifier",
    ])
    contextMenus.created.length = 0
    await updateSettings({ contextMenu: false })
    await menus.show([], tab)
    expect(contextMenus.created).toEqual([])
  })

  it("copies the right-clicked field's identifier from the frame", async () => {
    const { menus } = setUp()
    await menus.show([], tab)
    pageModule.sendToFrame.mockResolvedValueOnce("tenant_code")
    contextMenus.click(
      { menuItemId: "loginMenus.copyIdentifier", frameId: 2 },
      tab,
    )
    await vi.waitFor(() =>
      expect(copyText).toHaveBeenCalledWith("tenant_code", false),
    )
    expect(pageModule.sendToFrame).toHaveBeenCalledWith(tab.id, 2, {
      type: "elementIdentifier",
    })
  })
})

describe("right-click shortcuts", () => {
  it("keeps aliases, uses server names for matching emails, and shows saved subdomains", async () => {
    const { menus } = setUp()
    const account = (host: string) => ({
      ...accountVault,
      id: host,
      label: `alice@example.com · ${host}`,
      labelLines: ["alice@example.com", host],
      logins: [
        {
          ...someone,
          username: "admin",
          host: "nas.example.com",
          title: "nas.example.com",
        },
        {
          ...someone,
          id: "git",
          title: "GitLab",
          username: "admin",
          host: "git.example.com",
        },
      ],
    })
    await menus.show(
      [account("bitwarden.com"), account("vault.example.com")],
      tab,
    )
    expect(
      contextMenus.created
        .filter((item) => item.enabled === false)
        .map((item) => item.title),
    ).toEqual(["Bitwarden · bitwarden.com", "Bitwarden · vault.example.com"])
    expect(loginMenu("admin · nas.example.com")).toBeDefined()
    expect(loginMenu("GitLab · admin · git.example.com")).toBeDefined()
  })

  it("offers a locked account without listing its old items and targets the correct vault", async () => {
    const { menus } = setUp()
    const open = vi.spyOn(fakeBrowser.action, "openPopup").mockResolvedValue()
    await menus.show(
      [{ ...accountVault, status: "locked", logins: [someone] }],
      tab,
    )
    expect(loginMenu("someone")).toBeUndefined()
    const unlock = loginMenu("Unlock Bitwarden…")
    expect(unlock).toBeDefined()
    contextMenus.click({ menuItemId: unlock?.id ?? "" }, tab)
    await vi.waitFor(() => expect(open).toHaveBeenCalled())
    expect(await takeRequestedView()).toEqual({
      name: "connect",
      kind: "bitwarden",
      vaultId: accountVault.id,
    })
  })

  it("leaves room for another vault and links to all matches when the first exceeds the limit", async () => {
    const { menus } = setUp()
    const logins = Array.from({ length: 25 }, (_, i) => ({
      ...someone,
      id: String(i),
      username: `user${i}`,
    }))
    await menus.show(
      [
        { ...accountVault, logins },
        { ...accountVault, id: "bitwarden:b", label: "Work", logins: [shared] },
      ],
      tab,
    )
    expect(
      contextMenus.created.filter((item) => item.id.includes(".login.")),
    ).toHaveLength(20)
    expect(loginMenu("Shared account")).toBeDefined()
    expect(loginMenu("View All Logins…")).toBeDefined()
  })

  it("does not offer edit for a read-only collection or a non-editable Passwords item", async () => {
    const { menus } = setUp()
    const grouping = {
      organizationId: "org",
      folderId: null,
      collectionReadOnly: true,
      collectionIds: ["c"],
    }
    await menus.show(
      [
        { ...accountVault, logins: [{ ...someone, grouping }] },
        {
          id: "apple",
          label: "Passwords",
          kind: "apple",
          status: "ready",
          logins: [shared],
        },
      ],
      tab,
    )
    expect(id("detail", "someone")).toBeTruthy()
    expect(id("edit", "someone")).toBe("")
    expect(id("edit", "Shared account")).toBe("")
  })

  it.each(["detail", "edit"])(
    "requests %s by identity only, without opening a different tab's item",
    async (action) => {
      const { menus, vaults, calls } = setUp()
      const open = vi.spyOn(fakeBrowser.action, "openPopup").mockResolvedValue()
      await menus.show(vaults, tab)
      const menuItemId = id(action, "someone")
      contextMenus.click({ menuItemId }, { ...tab, id: TAB + 1 })
      contextMenus.click({ menuItemId }, tab)
      await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1))
      expect(await takeRequestedView()).toEqual({
        name: "menuLogin",
        vaultId: accountVault.id,
        loginId: someone.id,
        tabId: TAB,
        origin: "https://example.com",
        edit: action === "edit",
      })
      expect(calls.credential).not.toHaveBeenCalled()
    },
  )

  it.each([
    ["search", { name: "main", fresh: true }],
    ["generator", { name: "generator" }],
    ["add", { name: "add" }],
  ] as const)("opens %s directly", async (action, view) => {
    const { menus, vaults } = setUp()
    const open = vi.spyOn(fakeBrowser.action, "openPopup").mockResolvedValue()
    await menus.show(vaults, tab)
    contextMenus.click({ menuItemId: `loginMenus.${action}` }, tab)
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1))
    expect(await takeRequestedView()).toEqual(view)
  })
  it("opens site settings with only the actual host", async () => {
    const { menus, vaults } = setUp()
    const create = vi.spyOn(fakeBrowser.tabs, "create")
    await menus.show(vaults, tab)
    contextMenus.click(
      { menuItemId: "loginMenus.site" },
      { ...tab, url: "https://auth.example.com/private?query=value" },
    )
    expect(create).toHaveBeenCalledWith({
      url: expect.stringMatching(
        /options\.html#sites\?host=auth\.example\.com$/,
      ),
    })
  })
})

it("sorts recent, exact host, favorite and other logins within their vault", async () => {
  const { menus } = setUp()
  await rememberUsername(TAB, "example.com", "last", {
    vaultId: accountVault.id,
    loginId: "last",
  })
  const logins = ["other", "star", "exact", "last"].map((name) => ({
    id: name,
    username: name,
    title: name,
    favorite: name === "star",
    host: name === "exact" ? "example.com" : "sub.example.com",
  }))
  await menus.show([{ ...accountVault, logins }], tab)
  expect(
    contextMenus.created
      .filter((item) => item.id.includes(".login."))
      .map((item) => item.title),
  ).toEqual([
    "last · sub.example.com",
    "exact",
    "star · sub.example.com",
    "other · sub.example.com",
  ])
})

it("labels both namesakes with their saved hosts, including the current site", async () => {
  const { menus } = setUp()
  const logins = ["example.com", "docs.example.com"].map((host) => ({
    id: host,
    username: "alex",
    title: host,
    host,
  }))
  await menus.show([{ ...accountVault, logins }], tab)
  expect(loginMenu("alex · example.com")).toBeDefined()
  expect(loginMenu("alex · docs.example.com")).toBeDefined()
})
