import { storage } from "wxt/utils/storage"
import { generatePassword } from "@/lib/generator"
import { isStringArray } from "@/lib/guards"
import { type Language, resolveLanguage } from "@/lib/i18n/language"
import { passwordProfileFor } from "@/lib/password-profile"
import type { FrameRef } from "@/lib/providers/types"
import { serialQueue } from "@/lib/serial-queue"
import { getSettings } from "@/lib/settings"
import { siteDomainOf } from "@/lib/site"
import type { VaultView } from "./api"
import { fillLogin, fillNewPassword, passwordForFrame } from "./autofill"
import { copyText } from "./clipboard"
import { addHistory } from "./history"
import {
  loginMenuGroups,
  type MenuEntry,
  type MenuGroups,
} from "./login-menu-items"
import { sendToFrame, webPage } from "./page"
import { openPopup } from "./popup-window"
import type { Providers } from "./providers"
import { recallSignIn } from "./recent-usernames"

const ACTIONS = [
  "fill",
  "copyUsername",
  "copyPassword",
  "copyCode",
  "detail",
  "edit",
] as const
type Action = (typeof ACTIONS)[number]
const GENERATE_ID = "loginMenus.generate"
const GENERATE_FILL_ID = "loginMenus.generateFill"
const COPY_IDENTIFIER_ID = "loginMenus.copyIdentifier"
/**
 * The IDs of the top-level menus the last rendering made; removing them removes their submenus.
 * Kept in storage.local, which a browser restart does not clear, so menus Chrome keeps from an
 * earlier session can still be found and removed. They hold no logins.
 */
const madeMenusItem = storage.defineItem<string[]>(
  "local:loginMenus.topLevel",
  {
    fallback: [],
  },
)
/**
 * The logins the submenus list and the page they were listed for. Kept in storage.session rather
 * than in memory: the menus outlive the service worker, and a click can start a new one.
 */
const listingItem = storage.defineItem<Listing>("session:loginMenus.listing")
/**
 * What the menus show, as the last rendering made them, so a rendering that would make the same
 * menus is left out. Kept in storage.session for the same reason as the listing, also while no
 * logins are listed.
 */
const renderedItem = storage.defineItem<string>("session:loginMenus.rendered")
/** Web pages only; "all" would also fill the toolbar button's own menu. */
const CONTEXTS: Browser.contextMenus.CreateProperties["contexts"] = [
  "page",
  "frame",
  "editable",
  "selection",
  "link",
  "image",
]

/** The menus' texts; kept here so the background does not carry the whole catalog. */
const TITLES: Record<
  Language,
  Record<
    | Action
    | "generate"
    | "generateFill"
    | "copyIdentifier"
    | "search"
    | "add"
    | "generator"
    | "site"
    | "unlock"
    | "more"
    | "all",
    string
  >
> = {
  "zh-CN": {
    fill: "填充登录",
    detail: "查看详情",
    edit: "编辑条目…",
    add: "添加登录项…",
    search: "搜索登录项…",
    all: "查看全部登录项…",
    unlock: "解锁",
    generator: "打开生成器…",
    more: "更多",
    site: "此网站的设置…",
    copyUsername: "复制用户名",
    copyPassword: "复制密码",
    copyCode: "复制验证码",
    generate: "生成密码并复制",
    generateFill: "生成密码并填充",
    copyIdentifier: "复制元素标识",
  },
  en: {
    fill: "Fill Login",
    detail: "View Details",
    edit: "Edit Item…",
    add: "Add Login…",
    search: "Search Logins…",
    all: "View All Logins…",
    unlock: "Unlock",
    generator: "Open Generator…",
    more: "More",
    site: "Settings for This Site…",
    copyUsername: "Copy Username",
    copyPassword: "Copy Password",
    copyCode: "Copy Verification Code",
    generate: "Generate Password and Copy",
    generateFill: "Generate Password and Fill",
    copyIdentifier: "Copy Element Identifier",
  },
}

/** What a login's submenu offers: copying a username or a code only when it has one. */
function actionsOf(entry: MenuEntry): Action[] {
  return ACTIONS.filter(
    (action) =>
      (action !== "copyUsername" || entry.username) &&
      (action !== "copyCode" || entry.hasCode) &&
      (action !== "edit" || entry.editable),
  )
}

interface Listing {
  /**
   * Different for each rendering and part of its menu IDs, so a click on a menu that was opened
   * before the logins changed matches nothing rather than whichever login took its place.
   */
  renderId: string
  tabId: number
  /** The origin of the page the logins were listed for. */
  origin: string
  entries: MenuEntry[]
  locked: MenuGroups["locked"]
}

/** The tab the logins are listed for; only what identifies its page. */
type ListedTab = Pick<Browser.tabs.Tab, "id" | "url">

const ITEM_ID = /^loginMenus\.(\w+)\.([\da-f]+)\.(\d+)$/

function itemId(action: Action, renderId: string, index: number): string {
  return `loginMenus.${action}.${renderId}.${index}`
}

function isAction(value: string | undefined): value is Action {
  return (ACTIONS as readonly (string | undefined)[]).includes(value)
}

/** A generated password, copied as a secret and kept in the generator's history. */
async function copyGenerated(
  password: string,
  tabUrl: string | undefined,
): Promise<void> {
  await copyText(password, true)
  await addHistory(password, webPage(tabUrl)?.hostname ?? null)
}

/**
 * The browser's context menu for the active page: the page's logins under a heading for each vault,
 * each with a submenu that fills it or copies its username, password or verification code, and
 * entries that generate a password and fill it into the right-clicked field or copy it. The logins
 * follow the active page, which the toolbar recomputes as tabs change.
 */
export class LoginMenus {
  /** Changes of the menus run one after another, so no ID is made twice. */
  private readonly changes = serialQueue()

  constructor(private readonly providers: Providers) {
    browser.contextMenus.onClicked.addListener((info, tab) => {
      if (typeof info.menuItemId !== "string" || tab?.id === undefined) return
      void this.clicked(
        info.menuItemId,
        tab.id,
        info.frameId ?? 0,
        tab.url,
      ).catch(() => {})
    })
  }

  /** Lists the logins of the active tab's page in the submenus, or leaves them out when it has none. */
  show(vaults: VaultView[], tab: ListedTab | undefined): Promise<void> {
    return this.changes(() => render(vaults, tab).catch(() => {}))
  }

  private async clicked(
    menuItemId: string,
    tabId: number,
    frameId: number,
    tabUrl: string | undefined,
  ): Promise<void> {
    if (!menuItemId.startsWith("loginMenus.")) return
    const page = webPage(tabUrl)
    if (menuItemId === "loginMenus.search")
      return openPopup({ name: "main", fresh: true })
    if (menuItemId === "loginMenus.add") return openPopup({ name: "add" })
    if (menuItemId === "loginMenus.generator")
      return openPopup({ name: "generator" })
    if (menuItemId === "loginMenus.site") {
      if (page)
        await browser.tabs.create({
          url: browser.runtime.getURL(
            `/options.html#sites?host=${encodeURIComponent(page.hostname)}`,
          ),
        })
      return
    }
    if (menuItemId === GENERATE_ID) {
      const host = page?.hostname ?? null
      const { options, limits } = await passwordProfileFor(host)
      await copyGenerated(generatePassword(options, limits), tabUrl)
      return
    }
    if (menuItemId === GENERATE_FILL_ID) {
      const password = await passwordForFrame(tabId, frameId)
      const filled = await fillNewPassword(tabId, frameId, password).catch(
        () => false,
      )
      // Without a field to take it, or where filling is turned off, the password is copied instead,
      // so choosing the entry is never lost.
      if (!filled) await copyGenerated(password, tabUrl)
      return
    }
    if (menuItemId === COPY_IDENTIFIER_ID) {
      const identifier = await sendToFrame<string | null>(tabId, frameId, {
        type: "elementIdentifier",
      }).catch(() => null)
      if (identifier) await copyText(identifier, false)
      return
    }
    const match = ITEM_ID.exec(menuItemId)
    if (!match || !page) return
    // Browser menus are shared across windows and may have outlived their page.
    const listing = await listingItem.getValue()
    if (
      !listing ||
      listing.renderId !== match[2] ||
      listing.tabId !== tabId ||
      page.origin !== listing.origin
    )
      return
    const index = Number(match[3])
    const action = match[1]
    if (action === "unlock") {
      const vault = listing.locked[index]
      if (vault)
        await openPopup({
          name: "connect",
          kind: vault.kind,
          vaultId: vault.vaultId,
        })
      return
    }
    const entry = listing.entries[index]
    if (entry && isAction(action) && actionsOf(entry).includes(action))
      await this.runLoginAction(action, entry, page, { tabId, frameId })
  }

  private async runLoginAction(
    action: Action,
    entry: MenuEntry,
    page: URL,
    tab: FrameRef,
  ): Promise<void> {
    const { vaultId, loginId } = entry
    const provider = this.providers.providerOf(vaultId)
    switch (action) {
      case "detail":
      case "edit":
        return openPopup({
          name: "menuLogin",
          vaultId,
          loginId,
          tabId: tab.tabId,
          origin: page.origin,
          edit: action === "edit",
        })
      case "fill":
        // The fill checks that the right-clicked frame's page is one the login is for.
        await fillLogin(
          this.providers,
          tab.tabId,
          tab.frameId,
          vaultId,
          loginId,
        )
        return
      case "copyUsername":
        await copyText(entry.username, false)
        return
      case "copyPassword": {
        const credential = await provider.credential(vaultId, loginId, page)
        // An empty copy would clear what the clipboard holds.
        if (credential.password) await copyText(credential.password, true)
        return
      }
      case "copyCode": {
        const { code } = await provider.oneTimeCode(vaultId, loginId, page, tab)
        await copyText(code, true)
        return
      }
    }
  }
}

async function render(
  vaults: VaultView[],
  tab: ListedTab | undefined,
): Promise<void> {
  const settings = await getSettings()
  const language = resolveLanguage(settings.language)
  const page = webPage(tab?.url)
  const tabId = tab?.id
  const listing = settings.contextMenu && page !== null && tabId !== undefined
  const recent =
    listing && vaults.some((vault) => vault.logins.length)
      ? await recallSignIn(tabId, siteDomainOf(page.hostname))
      : null
  const menu = loginMenuGroups(
    listing ? vaults : [],
    page?.hostname ?? "",
    recent,
  )
  const entries = menu.groups.flatMap((group) => group.entries)
  const hasListing = entries.length > 0 || menu.locked.length > 0
  const rendering = JSON.stringify({
    contextMenu: settings.contextMenu,
    language,
    menu,
    listing: hasListing ? { tabId, origin: page?.origin } : null,
  })
  if ((await renderedItem.getValue()) === rendering) return
  // A rendering that stops halfway leaves no record, so the next one starts over.
  await renderedItem.removeValue()
  const renderId = crypto.randomUUID().slice(0, 8)

  const removed = await removeOwn()
  if (listing && hasListing) {
    await listingItem.setValue({
      renderId,
      tabId,
      origin: page.origin,
      entries,
      locked: menu.locked,
    })
  } else {
    await listingItem.removeValue()
  }
  const made = settings.contextMenu
    ? await createMenus(menu, renderId, TITLES[language])
    : []
  const madeOthers =
    made.length !== removed.length ||
    made.some((menuId, index) => menuId !== removed[index])
  if (madeOthers) await madeMenusItem.setValue(made)
  await renderedItem.setValue(rendering)
}

/**
 * Makes the menus: each listed vault's heading and logins, then the generator's entries. Returns
 * the IDs of the top-level menus it made.
 */
async function createMenus(
  menu: MenuGroups,
  renderId: string,
  titles: (typeof TITLES)[Language],
): Promise<string[]> {
  const made: string[] = []
  const pending: Promise<void>[] = []
  // Chrome registers these in call order. Do not wait a round trip per menu item.
  const add = (
    properties: Browser.contextMenus.CreateProperties & { id: string },
  ) => {
    pending.push(create({ contexts: CONTEXTS, ...properties }))
    if (properties.parentId === undefined) made.push(properties.id)
  }
  const separator = (key: string, parentId?: string) =>
    add({
      id: `loginMenus.${renderId}.separator.${key}`,
      type: "separator",
      parentId,
    })
  let index = 0
  for (const [vaultIndex, group] of menu.groups.entries()) {
    if (vaultIndex > 0) separator(String(vaultIndex))
    add({
      id: `loginMenus.${renderId}.vault.${vaultIndex}`,
      title: group.title,
      enabled: false,
    })
    for (const entry of group.entries) {
      const parentId = `loginMenus.${renderId}.login.${index}`
      add({ id: parentId, title: entry.name })
      for (const action of actionsOf(entry)) {
        if (action === "detail") separator(`details.${index}`, parentId)
        add({
          id: itemId(action, renderId, index),
          parentId,
          title: titles[action],
        })
        if (action === "fill") separator(`copy.${index}`, parentId)
      }
      index++
    }
  }
  if (menu.groups.length) separator("end")
  for (const [i, vault] of menu.locked.entries()) {
    add({
      id: `loginMenus.unlock.${renderId}.${i}`,
      title: `${titles.unlock} ${vault.title}…`,
    })
  }
  if (menu.canAdd)
    add({
      id: "loginMenus.search",
      title: menu.overflow ? titles.all : titles.search,
    })
  if (menu.canAdd && !menu.groups.length)
    add({ id: "loginMenus.add", title: titles.add })
  if (menu.canAdd || menu.locked.length)
    add({ id: "loginMenus.tools", type: "separator" })
  add({
    id: GENERATE_FILL_ID,
    title: titles.generateFill,
    contexts: ["editable"],
  })
  add({ id: GENERATE_ID, title: titles.generate })
  const more = "loginMenus.more"
  add({ id: more, title: titles.more })
  if (menu.groups.length)
    add({ id: "loginMenus.add", parentId: more, title: titles.add })
  add({
    id: "loginMenus.generator",
    parentId: more,
    title: titles.generator,
  })
  add({
    id: "loginMenus.site",
    parentId: more,
    title: titles.site,
    documentUrlPatterns: ["http://*/*", "https://*/*"],
  })
  add({
    id: COPY_IDENTIFIER_ID,
    parentId: more,
    title: titles.copyIdentifier,
    contexts: ["editable"],
  })
  await Promise.all(pending)
  return made
}

function create(
  properties: Browser.contextMenus.CreateProperties,
): Promise<void> {
  return new Promise((resolve) => {
    browser.contextMenus.create(properties, () => {
      // Reading the error marks it as handled; a menu that could not be made is left out.
      void browser.runtime.lastError
      resolve()
    })
  })
}

/**
 * Takes away the menus made here, which removes their submenus too; the extension's others stay.
 * Returns the top-level IDs the last rendering stored.
 */
async function removeOwn(): Promise<string[]> {
  const stored: unknown = await madeMenusItem.getValue()
  const made = isStringArray(stored) ? stored : []
  await Promise.all(
    [
      ...new Set([GENERATE_ID, GENERATE_FILL_ID, COPY_IDENTIFIER_ID, ...made]),
    ].map((id) => browser.contextMenus.remove(id).catch(() => {})),
  )
  return made
}
