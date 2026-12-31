import { expect } from "vitest"
import { it, openSitePage } from "./fixtures"
import { saveShot } from "./layout-faults"
import {
  buttonNamed,
  byRole,
  exactText,
  expectFocus,
  expectInput,
  named,
  roleWithText,
} from "./locators"
import { resetWithLogin } from "./mock-bitwarden"

declare const chrome: typeof browser

it("registers native menu children and resolves the requested login in the popup", async ({
  site,
  server,
  extension,
}) => {
  resetWithLogin(server, {
    id: "menu-login",
    name: "Work portal",
    username: "alice",
    password: "Mock-login-2026",
    uri: site.origin,
  })
  await extension.seedBitwarden({ server, settings: { contextMenu: true } })
  // Keep the website active while opening the extension in a background tab.
  const popup = await extension.context.newPage()
  await popup.setViewportSize({ width: 380, height: 600 })
  const capture = async (name: string) => {
    await saveShot(popup, name, { animations: "allow" })
  }
  const page = await openSitePage(extension, site.origin, "login")
  await page.bringToFront()
  // Chrome's native context menu isn't page DOM. A no-op update rejects for an unregistered ID.
  await expect
    .poll(
      () =>
        extension.serviceWorker.evaluate(async () => {
          const { storage, contextMenus } = chrome
          const key = "loginMenus.listing"
          const listing = (await storage.session.get(key))[key] as
            | {
                renderId: string
                tabId: number
                origin: string
                entries: { vaultId: string; loginId: string; name: string }[]
              }
            | undefined
          const entry = listing?.entries[0]
          if (!listing || !entry) return null
          const ids = [
            "detail",
            "edit",
            "fill",
            "fillField",
            "pin",
            "copyPassword",
          ].map((action) => `loginMenus.${action}.${listing.renderId}.0`)
          ids.push(
            "loginMenus.role.username",
            "loginMenus.role.auto",
            "loginMenus.pause.tab",
            "loginMenus.site",
            "loginMenus.generator",
            "loginMenus.add",
            "loginMenus.search",
          )
          await Promise.all(ids.map((id) => contextMenus.update(id, {})))
          // Hand off the same reference that a native click queues, without transmitting credentials.
          await storage.session.set({
            "popup.view": {
              name: "menuLogin",
              origin: listing.origin,
              tabId: listing.tabId,
              vaultId: entry.vaultId,
              loginId: entry.loginId,
              edit: false,
            },
          })
          return entry.name
        }),
      { timeout: 5000 },
    )
    .toBe("Work portal · alice")
  await popup.goto(extension.extensionUrl("popup.html"))
  await popup.getByText("Login details").waitFor({ timeout: 5000 })
  await exactText(popup, "Work portal").waitFor({ timeout: 5000 })
  await exactText(popup, "alice").waitFor({ timeout: 5000 })

  popup.setDefaultTimeout(5000)
  const back = () => buttonNamed(popup, "Back").click()
  const recent = async () => {
    await byRole(popup, "button", "Keyward menu").click()
    await byRole(popup, "menuitem", "Recently used").click()
  }
  await back()
  const login = exactText(popup, "alice").first()
  await login.click({ button: "right" })
  await named(popup, "menuitem", "Pin on this site").click()
  await popup.locator('[aria-label="Pinned on this site"]').waitFor()
  await popup.locator('[role="menu"]').waitFor({ state: "detached" })
  await popup.mouse.move(0, 0)
  await capture("site-pin")
  await login.click({ button: "right" })
  await named(popup, "menuitem", "Unpin on this site").click()
  await popup
    .locator('[aria-label="Pinned on this site"]')
    .waitFor({ state: "detached" })
  await recent()
  await byRole(popup, "button", "Open General settings").waitFor()
  const options = await extension.openExtensionPage(
    "options.html#general?section=recent",
  )
  const remember = named(options, "switch", /Remember the last 10/)
  await expectFocus(remember)
  expect(await remember.getAttribute("aria-checked")).toBe("false")
  await remember.click()
  await popup.getByText("No recent fills").waitFor()
  await back()
  await page.bringToFront()
  await page.locator("#username").click()
  await roleWithText(
    page.frameLocator('iframe[src*="inline-menu.html"]'),
    "menuitem",
    "alice",
  )
    .first()
    .click({ timeout: 5000 })
  await expectInput(page.locator("#username"), "alice")
  await recent()
  const row = roleWithText(popup, "button", "alice").first()
  await row.waitFor()
  await capture("recent-fills")
  await row.click()
  await popup.getByText("Login details").waitFor()
  await back()
  await byRole(popup, "button", "Clear all").click()
  await popup.getByText("No recent fills").waitFor()
  await remember.click()
  await expect.poll(() => remember.getAttribute("aria-checked")).toBe("false")
  await popup.getByText("Recently used is off").waitFor()
  await options.close()
  await back()
  await page.bringToFront()
  const activeId = await extension.serviceWorker.evaluate(async () => {
    const { storage } = chrome
    const key = "loginMenus.listing"
    return ((await storage.session.get(key))[key] as { tabId: number }).tabId
  })
  // Simulate a native row left behind when a previous worker stopped during rendering.
  await extension.serviceWorker.evaluate(() => {
    const { contextMenus } = chrome
    contextMenus.create({
      id: "loginMenus.unlock.abcd.0",
      title: "Stale vault",
      contexts: ["page"],
    })
  })
  await extension.serviceWorker.evaluate(
    ({ tabId, host }) =>
      chrome.storage.session.set({
        sitePauses: [{ tabId, host, until: null }],
      }),
    { tabId: activeId, host: new URL(site.origin).hostname },
  )
  const resume = byRole(popup, "button", "Resume")
  await resume.waitFor()
  await expect
    .poll(
      () =>
        extension.serviceWorker.evaluate(async () => {
          const { contextMenus } = chrome
          await contextMenus.update("loginMenus.pause.resume", {})
          await contextMenus.update("setUpCode", {})
          return contextMenus.update("loginMenus.unlock.abcd.0", {}).then(
            () => true,
            () => false,
          )
        }),
      { timeout: 5000 },
    )
    .toBe(false)
  await capture("site-pause")
  await resume.click()
  await resume.waitFor({ state: "detached" })
})

it("targets a single field and round-trips field corrections independently of the popup", async ({
  site,
  server,
  extension,
}) => {
  await extension.seedBitwarden({
    server,
    settings: { contextMenu: true, menuTrigger: "click" },
  })
  const page = await extension.context.newPage()
  page.setDefaultTimeout(5000)
  await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
  await page.bringToFront()
  // Keep Chrome's native menu out of the headless run. The extension still
  // receives a trusted contextmenu event and must capture the correct field.
  await page.evaluate(() => {
    document.addEventListener("contextmenu", (event) => event.preventDefault())
  })
  const activeId = await extension.serviceWorker.evaluate(async () => {
    const { tabs } = chrome
    const [tab] = await tabs.query({ active: true, currentWindow: true })
    if (!tab?.id) throw new Error("Missing active test tab")
    return tab.id
  })
  const rightClick = async () => {
    await page.locator("#username").click({ button: "right" })
    await page.keyboard.press("Escape")
  }
  await page.locator("#password").fill("unchanged")
  await rightClick()
  const send = (command: object) =>
    extension.serviceWorker.evaluate(
      ({ tabId, message, origin }) =>
        chrome.tabs.sendMessage(tabId, {
          keywardContent: 1,
          origin,
          ...message,
        }),
      { tabId: activeId, message: command, origin: site.origin },
    )
  const target = (await send({ type: "inspectField" })) as {
    kind: string
    token: string
  }
  expect(target.kind).toBe("username")
  const previous = await page.locator("#password").inputValue()
  expect(
    await send({
      type: "fillField",
      kind: "username",
      token: target.token,
      value: "different",
    }),
  ).toBe(true)
  expect(await page.locator("#username").inputValue()).toBe("different")
  expect(await page.locator("#password").inputValue()).toBe(previous)
  await rightClick()
  const fieldKey = await send({ type: "setFieldRole", role: "unknown" })
  expect(typeof fieldKey).toBe("string")
  await extension.serviceWorker.evaluate(
    ({ key, origin }) =>
      chrome.storage.local.set({
        fieldRoles: [{ key, origin, role: "unknown" }],
      }),
    { key: fieldKey, origin: site.origin },
  )
  await expect.poll(() => send({ type: "inspectField" })).toBe(false)
  await page.reload({ waitUntil: "networkidle" })
  await page.evaluate(() => {
    document.addEventListener("contextmenu", (event) => event.preventDefault())
  })
  await rightClick()
  expect(await send({ type: "inspectField" })).toBe(false)
  const settings = await extension.openExtensionPage("options.html#sites", {
    timeout: 4000,
  })
  const corrections = byRole(settings, "group", "Field corrections")
  const field = corrections.getByRole("combobox")
  await field.click({ timeout: 5000 })
  expect(await byRole(settings, "option", "Current Password").count()).toBe(0)
  await named(settings, "option", "Username").click()
  await expect.poll(() => field.textContent()).toContain("Username")
  const downloadRules = async (name: string) => {
    await byRole(settings, "button", "Import or export site rules").click()
    const download = settings.waitForEvent("download", { timeout: 5000 })
    await named(settings, "menuitem", name).click()
    return (await download).path()
  }
  const shared = await downloadRules("Export sites and rules")
  const backup = await downloadRules("Export with field corrections")
  await field.click()
  // The short selected label must not squeeze longer options into the checkmark gutter.
  const auto = byRole(settings, "option", "Detect Automatically")
  const layout = await auto.evaluate((item) => {
    const label = document
      .createTreeWalker(item, NodeFilter.SHOW_TEXT)
      .nextNode()
    if (!label) throw new Error("Missing option text")
    const range = document.createRange()
    range.selectNodeContents(label)
    const text = range.getBoundingClientRect()
    const gutter = Number.parseFloat(getComputedStyle(item).paddingRight)
    return {
      lines: range.getClientRects().length,
      overflow: text.right + gutter - item.getBoundingClientRect().right,
    }
  })
  expect(layout.lines).toBe(1)
  expect(layout.overflow).toBeLessThanOrEqual(1)
  await auto.click()
  await corrections.waitFor({ state: "detached", timeout: 5000 })
  const dialog = settings.getByRole("alertdialog")
  for (const file of [shared, backup]) {
    await settings.locator("input[type=file]").setInputFiles(file)
    await dialog.waitFor()
    expect((await dialog.textContent())?.includes("field corrections")).toBe(
      file === backup,
    )
    // The confirm button rejects pointer clicks during the double-click guard.
    await buttonNamed(dialog, "Import").press("Enter")
    await dialog.waitFor({ state: "hidden" })
    if (file === shared) {
      await exactText(settings, "Imported.").waitFor()
      expect(await corrections.count()).toBe(0)
    }
  }
  await field.click({ timeout: 5000 })
  await byRole(settings, "option", "Detect Automatically").click()
  await corrections.waitFor({ state: "detached", timeout: 5000 })
  await page.bringToFront()
  await rightClick()
  await expect
    .poll(() => send({ type: "inspectField" }))
    .toMatchObject({ kind: "username" })
})

it("keeps the icon off an ignored password field after a reload changes its ID", async ({
  site,
  server,
  extension,
}) => {
  await extension.seedBitwarden({
    server,
    settings: { contextMenu: true, menuTrigger: "click" },
  })
  const page = await extension.context.newPage()
  const url = `${site.origin}/keys`
  let version = 0
  await page.route(url, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<style>input {display: block; margin: 50px; width: 320px; height: 40px}</style>
        <form><input id="input-${++version}" type="password" placeholder="API key"></form>
        <form><input id="control" type="password" placeholder="Password"></form>
        <script>document.addEventListener("contextmenu", event => event.preventDefault())</script>`,
    }),
  )
  await page.goto(url, { waitUntil: "networkidle" })
  await page.bringToFront()
  const field = page.getByPlaceholder("API key")
  const control = page.locator("#control")
  const hasIcon = (locator: typeof field) =>
    locator.evaluate((node) => {
      const { right, top, height } = node.getBoundingClientRect()
      return (
        document.elementFromPoint(right - 18, top + height / 2)?.localName ===
        "keyward-field-icons"
      )
    })
  await field.focus()
  await expect.poll(() => hasIcon(field)).toBe(true)
  const before = await field.getAttribute("id")
  await field.click({ button: "right" })
  await page.keyboard.press("Escape")
  await extension.serviceWorker.evaluate(async (origin) => {
    const { tabs, storage } = chrome
    const [tab] = await tabs.query({ active: true, currentWindow: true })
    if (!tab?.id) throw new Error("No test tab")
    const key = await tabs.sendMessage(tab.id, {
      keywardContent: 1,
      origin,
      type: "setFieldRole",
      role: "unknown",
    })
    if (typeof key !== "string") throw new Error("No persistent field key")
    await storage.local.set({
      fieldRoles: [{ key, origin, role: "unknown" }],
    })
  }, site.origin)
  await expect.poll(() => hasIcon(field)).toBe(false)
  await page.reload({ waitUntil: "networkidle" })
  expect(await field.getAttribute("id")).not.toBe(before)
  await control.focus()
  await expect.poll(() => hasIcon(control)).toBe(true)
  await field.click()
  await expect.poll(() => hasIcon(control)).toBe(false)
  expect(await hasIcon(field)).toBe(false)
  await control.focus()
  await expect.poll(() => hasIcon(control)).toBe(true)
  const box = await control.boundingBox()
  if (!box) throw new Error("Missing control field")
  await page.mouse.click(box.x + box.width - 18, box.y + box.height / 2)
  await page
    .locator('iframe[src*="inline-menu.html"]')
    .waitFor({ timeout: 4000 })
  await field.click()
  await page
    .locator('iframe[src*="inline-menu.html"]')
    .waitFor({ state: "hidden", timeout: 4000 })
  await extension.serviceWorker.evaluate(() =>
    chrome.storage.local.set({
      fieldRoles: [],
    }),
  )
  await expect.poll(() => hasIcon(field)).toBe(true)
})
