import { expect, it } from "vitest"
import { launchExtension } from "./harness"
import { startMockBitwarden } from "./mock-bitwarden"
import { startTestSite } from "./test-site"

interface MenuBrowser {
  chrome: {
    tabs: {
      query(options: object): Promise<{ id?: number }[]>
      sendMessage(id: number, message: object): Promise<unknown>
    }
    storage: {
      local: { set(value: Record<string, unknown>): Promise<void> }
      session: {
        get(key: string): Promise<Record<string, unknown>>
        set(value: Record<string, unknown>): Promise<void>
      }
    }
    contextMenus: {
      create(properties: object): void
      update(id: string, changes: object): Promise<void>
    }
  }
}

it("registers native menu children and resolves the requested login in the popup", async () => {
  const site = await startTestSite()
  const server = await startMockBitwarden()
  const extension = await launchExtension()
  try {
    server.reset({
      ciphers: [
        {
          Id: "menu-login",
          Type: 1,
          Edit: true,
          Reprompt: 0,
          Name: server.encrypt("Work portal"),
          Login: {
            Username: server.encrypt("alice"),
            Password: server.encrypt("Mock-login-2026"),
            Uris: [{ Uri: server.encrypt(site.origin), Match: null }],
          },
        },
      ],
    })
    await extension.seedBitwarden({ server, settings: { contextMenu: true } })
    // Keep the website active while opening the extension in a background tab.
    const popup = await extension.context.newPage()
    await popup.setViewportSize({ width: 380, height: 600 })
    const capture = async (name: string) => {
      if (process.env.KEYWARD_UI_SHOTS_DIR)
        await popup.screenshot({
          path: `${process.env.KEYWARD_UI_SHOTS_DIR}/${name}.png`,
        })
    }
    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await page.bringToFront()
    // Chrome's native context menu isn't page DOM. A no-op update rejects for an unregistered ID.
    await expect
      .poll(
        () =>
          extension.serviceWorker.evaluate(async () => {
            const { storage, contextMenus } = (
              globalThis as unknown as MenuBrowser
            ).chrome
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
    await popup
      .getByText("Work portal", { exact: true })
      .waitFor({ timeout: 5000 })
    await popup.getByText("alice", { exact: true }).waitFor({ timeout: 5000 })

    popup.setDefaultTimeout(5000)
    const back = () =>
      popup.getByRole("button", { name: "Back", exact: true }).click()
    const recent = async () => {
      await popup.getByRole("button", { name: "Keyward menu" }).click()
      await popup.getByRole("menuitem", { name: "Recently used" }).click()
    }
    await back()
    const login = popup.getByText("alice", { exact: true }).first()
    await login.click({ button: "right" })
    await popup
      .getByRole("menuitem", { name: "Pin on this site", exact: true })
      .click()
    await popup.locator('[aria-label="Pinned on this site"]').waitFor()
    await popup.locator('[role="menu"]').waitFor({ state: "detached" })
    await popup.mouse.move(0, 0)
    await capture("site-pin")
    await login.click({ button: "right" })
    await popup
      .getByRole("menuitem", { name: "Unpin on this site", exact: true })
      .click()
    await popup
      .locator('[aria-label="Pinned on this site"]')
      .waitFor({ state: "detached" })
    await recent()
    await popup.getByRole("button", { name: "Open General settings" }).waitFor()
    const options = await extension.openExtensionPage(
      "options.html#general?section=recent",
    )
    const remember = options.getByRole("switch", {
      name: /Remember the last 10/,
    })
    await expect
      .poll(() => remember.evaluate((el) => el === document.activeElement))
      .toBe(true)
    expect(await remember.getAttribute("aria-checked")).toBe("false")
    await remember.click()
    await popup.getByText("No recent fills").waitFor()
    await back()
    await page.bringToFront()
    await page.locator("#username").click()
    await page
      .frameLocator('iframe[src*="inline-menu.html"]')
      .getByRole("menuitem")
      .filter({ hasText: "alice" })
      .first()
      .click({ timeout: 5000 })
    await expect
      .poll(() => page.locator("#username").inputValue())
      .toBe("alice")
    await recent()
    const row = popup.getByRole("button").filter({ hasText: "alice" }).first()
    await row.waitFor()
    await capture("recent-fills")
    await row.click()
    await popup.getByText("Login details").waitFor()
    await back()
    await popup.getByRole("button", { name: "Clear all" }).click()
    await popup.getByText("No recent fills").waitFor()
    await remember.click()
    await expect.poll(() => remember.getAttribute("aria-checked")).toBe("false")
    await popup.getByText("Recently used is off").waitFor()
    await options.close()
    await back()
    await page.bringToFront()
    const activeId = await extension.serviceWorker.evaluate(async () => {
      const { storage } = (globalThis as unknown as MenuBrowser).chrome
      const key = "loginMenus.listing"
      return ((await storage.session.get(key))[key] as { tabId: number }).tabId
    })
    // Simulate a native row left behind when a previous worker stopped during rendering.
    await extension.serviceWorker.evaluate(() => {
      const { contextMenus } = (globalThis as unknown as MenuBrowser).chrome
      contextMenus.create({
        id: "loginMenus.unlock.abcd.0",
        title: "Stale vault",
        contexts: ["page"],
      })
    })
    await extension.serviceWorker.evaluate(
      ({ tabId, host }) =>
        (globalThis as unknown as MenuBrowser).chrome.storage.session.set({
          sitePauses: [{ tabId, host, until: null }],
        }),
      { tabId: activeId, host: new URL(site.origin).hostname },
    )
    const resume = popup.getByRole("button", { name: "Resume" })
    await resume.waitFor()
    await expect
      .poll(
        () =>
          extension.serviceWorker.evaluate(async () => {
            const { contextMenus } = (globalThis as unknown as MenuBrowser)
              .chrome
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
  } finally {
    await extension.close()
    await server.close()
    await site.close()
  }
})

it("targets a single field and round-trips field corrections independently of the popup", async () => {
  const site = await startTestSite()
  const server = await startMockBitwarden()
  const extension = await launchExtension()
  try {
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
      document.addEventListener("contextmenu", (event) =>
        event.preventDefault(),
      )
    })
    const activeId = await extension.serviceWorker.evaluate(async () => {
      const { tabs } = (globalThis as unknown as MenuBrowser).chrome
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
          (globalThis as unknown as MenuBrowser).chrome.tabs.sendMessage(
            tabId,
            { keywardContent: 1, origin, ...message },
          ),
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
        (globalThis as unknown as MenuBrowser).chrome.storage.local.set({
          fieldRoles: [{ key, origin, role: "unknown" }],
        }),
      { key: fieldKey, origin: site.origin },
    )
    await expect.poll(() => send({ type: "inspectField" })).toBe(false)
    await page.reload({ waitUntil: "networkidle" })
    await page.evaluate(() => {
      document.addEventListener("contextmenu", (event) =>
        event.preventDefault(),
      )
    })
    await rightClick()
    expect(await send({ type: "inspectField" })).toBe(false)
    const settings = await extension.openExtensionPage("options.html#sites")
    settings.setDefaultTimeout(4000)
    const corrections = settings.getByRole("group", {
      name: "Field corrections",
    })
    const field = corrections.getByRole("combobox")
    await field.click({ timeout: 5000 })
    expect(
      await settings.getByRole("option", { name: "Current Password" }).count(),
    ).toBe(0)
    await settings
      .getByRole("option", { name: "Username", exact: true })
      .click()
    await expect.poll(() => field.textContent()).toContain("Username")
    const downloadRules = async (name: string) => {
      await settings
        .getByRole("button", { name: "Import or export site rules" })
        .click()
      const download = settings.waitForEvent("download", { timeout: 5000 })
      await settings.getByRole("menuitem", { name, exact: true }).click()
      return (await download).path()
    }
    const shared = await downloadRules("Export sites and rules")
    const backup = await downloadRules("Export with field corrections")
    await field.click()
    // The short selected label must not squeeze longer options into the checkmark gutter.
    const auto = settings.getByRole("option", { name: "Detect Automatically" })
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
      await dialog
        .getByRole("button", { name: "Import", exact: true })
        .press("Enter")
      await dialog.waitFor({ state: "hidden" })
      if (file === shared) {
        await settings.getByText("Imported.", { exact: true }).waitFor()
        expect(await corrections.count()).toBe(0)
      }
    }
    await field.click({ timeout: 5000 })
    await settings.getByRole("option", { name: "Detect Automatically" }).click()
    await corrections.waitFor({ state: "detached", timeout: 5000 })
    await page.bringToFront()
    await rightClick()
    await expect
      .poll(() => send({ type: "inspectField" }))
      .toMatchObject({ kind: "username" })
  } finally {
    await extension.close()
    await server.close()
    await site.close()
  }
})

it("keeps the icon off an ignored password field after a reload changes its ID", async () => {
  const site = await startTestSite()
  const server = await startMockBitwarden()
  const extension = await launchExtension()
  try {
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
      const { tabs, storage } = (globalThis as unknown as MenuBrowser).chrome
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
      (globalThis as unknown as MenuBrowser).chrome.storage.local.set({
        fieldRoles: [],
      }),
    )
    await expect.poll(() => hasIcon(field)).toBe(true)
  } finally {
    await extension.close()
    await server.close()
    await site.close()
  }
})
