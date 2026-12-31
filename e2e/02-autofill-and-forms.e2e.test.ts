import http from "node:http"
import type { Page } from "playwright-core"
import { afterEach, describe, expect } from "vitest"
import { CONTENT_MESSAGE, type ContentMessage } from "@/background/api"
import { suiteTest as it, openSitePage } from "./fixtures"
import {
  clickOverlay,
  clickToClose,
  type ExtensionHarness,
  launchExtension,
} from "./harness"
import { saveShot } from "./layout-faults"
import { listenOnLoopback } from "./local-server"
import {
  buttonNamed,
  byRole,
  exactText,
  expectCount,
  expectFocus,
  expectInput,
  named,
  roleWithText,
} from "./locators"
import {
  loginCipher,
  type MockBitwardenServer,
  resetWithLogin,
} from "./mock-bitwarden"
import type { TestSiteServer } from "./test-site"

declare const chrome: typeof browser

/** Standard RFC 6238 base32 TOTP test secret. */
const TEST_TOTP_SECRET = "JBSWY3DPEHPK3PXP"

describe("E2E 02 — Autofill, Quick Filter, Shadow DOM, Custom Fields & TOTP", () => {
  let extension: ExtensionHarness
  let bitwarden: MockBitwardenServer
  let site: TestSiteServer

  it.beforeAll(({ browser, server, testSite }) => {
    extension = browser
    bitwarden = server
    site = testSite
  })

  // A failed case must not leave another tab with the same URL for sendToContentScript.
  afterEach(async () => {
    for (const page of extension.context.pages()) {
      if (page.url().startsWith(`${site.origin}/`)) await page.close()
    }
  })

  async function openForm(path = "login") {
    return openSitePage(extension, site.origin, path)
  }

  async function seedAutofillVault(
    origin = site.origin,
    username = "target-alice@example.test",
  ) {
    const extraLogins = Array.from({ length: 4 }, (_, index) =>
      loginCipher(bitwarden, {
        id: `extra-${index + 1}`,
        name: `Extra Account ${index + 1}`,
        username: `extra${index + 1}@example.test`,
        password: "ExtraPass!2026",
        uri: origin,
      }),
    )

    bitwarden.reset({
      ciphers: [
        loginCipher(bitwarden, {
          id: "target-login",
          name: "Primary Target",
          username,
          password: "Targ3t!Strong#Pass99",
          totp: TEST_TOTP_SECRET,
          uri: origin,
          fields: [{ name: "company-code", value: "ACME-42" }],
        }),
        ...extraLogins,
      ],
    })
    await extension.seedBitwarden({ server: bitwarden })
  }

  it("pairs the login around a domain field and offers generation only in the registration form", async () => {
    await seedAutofillVault()
    const page = await extension.context.newPage()
    await page.route(`${site.origin}/accounts`, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<form><input name="username"><input name="domain" value="team">
          <input type="password" id="secret"><button>Sign in</button></form>
          <form id="create-account"><input type="email"><input type="password" id="other">
          <button>Continue</button></form>`,
      }),
    )
    await page.goto(`${site.origin}/accounts`, { waitUntil: "networkidle" })
    await page.locator("#secret").click()
    const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
    const rows = menu.getByRole("menuitem")
    await clickOverlay(
      menu,
      rows.filter({ hasText: "target-alice@example.test" }),
    )
    await expectInput(page.locator("#secret"), "Targ3t!Strong#Pass99")
    expect(await page.locator('[name="username"]').inputValue()).toBe(
      "target-alice@example.test",
    )
    expect(await page.locator('[name="domain"]').inputValue()).toBe("team")
    expect(await page.locator("#other").inputValue()).toBe("")
    await page.locator("#other").click()
    await rows
      .filter({ hasText: "Use a strong password" })
      .waitFor({ timeout: 5000 })
  })

  it("opens saved login details from registration without filling any fields", async () => {
    await seedAutofillVault()
    // Keep the active tab on the form when simulating Chrome opening its toolbar popup.
    const popup = await extension.context.newPage()
    const page = await extension.context.newPage()
    try {
      await page.goto(`${site.origin}/signup`, { waitUntil: "networkidle" })
      await page.bringToFront()
      await page.locator("#new-pass").click()
      const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
      await byRole(menu, "menuitem", "View saved logins").click({
        timeout: 5000,
      })
      await clickOverlay(
        menu,
        roleWithText(menu, "menuitem", "target-alice@example.test"),
      )
      await page
        .locator('iframe[src*="inline-menu.html"]')
        .waitFor({ state: "detached", timeout: 5000 })
      await popup.goto(extension.extensionUrl("popup.html"))
      await exactText(popup, "Login details").waitFor({ timeout: 5000 })
      await exactText(popup, "target-alice@example.test").waitFor({
        timeout: 5000,
      })
      for (const field of ["#new-pass", "#confirm-pass", "#signup-user"])
        expect(await page.locator(field).inputValue()).toBe("")
    } finally {
      await popup.close()
      await page.close()
    }
  })

  it("returns focus to the original password field after unlocking Bitwarden from the menu", async () => {
    await seedAutofillVault()
    await extension.seedBitwarden({ server: bitwarden, unlocked: false })
    bitwarden.addLogin({
      username: "other-device@example.test",
      password: "OtherDevice!2026",
      uri: site.origin,
    })
    const page = await openForm()
    const password = page.locator("#password")
    await password.click()
    const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
    await clickOverlay(menu, named(menu, "menuitem", /Unlock Bitwarden/))
    const popup = await extension.openRequestedPopup("connect")
    try {
      await popup.getByLabel("Master password").fill(bitwarden.masterPassword)
      await clickToClose(buttonNamed(popup, "Unlock"))
      await expect
        .poll(() =>
          password.evaluate(
            (input) => input === document.activeElement && document.hasFocus(),
          ),
        )
        .toBe(true)
      await menu
        .getByText("target-alice@example.test")
        .click({ trial: true, timeout: 5000 })
      // The sync after the unlock brings it.
      await byRole(menu, "menuitem", "other-device@example.test").waitFor({
        timeout: 5000,
      })
      await password.press("Escape")
      await page
        .locator('iframe[src*="inline-menu.html"]')
        .waitFor({ state: "detached", timeout: 5000 })
      expect(await password.inputValue()).toBe("")
      expect(await page.locator("#username").inputValue()).toBe("")
    } finally {
      if (!popup.isClosed()) await popup.close()
      await page.close()
    }
  })

  it("opens inline menu, filters >=5 logins, and fills username, password, and custom field", async () => {
    await seedAutofillVault()
    const page = await openForm()

    await page.locator("#username").click()
    const menuFrame = page.frameLocator(
      `iframe[src*="chrome-extension://${extension.extensionId}/inline-menu.html"]`,
    )

    const filterInput = menuFrame.getByPlaceholder("Filter logins…")
    await filterInput.waitFor({ timeout: 10_000 })
    await filterInput.fill("target-alice")

    const targetRow = roleWithText(
      menuFrame,
      "menuitem",
      "target-alice@example.test",
    )
    await targetRow.waitFor({ timeout: 5000 })
    await clickOverlay(menuFrame, targetRow)

    await expectInput(
      page.locator("#username"),
      "target-alice@example.test",
      5000,
    )
    expect(await page.locator("#password").inputValue()).toBe(
      "Targ3t!Strong#Pass99",
    )
    expect(await page.locator("#company-code").inputValue()).toBe("ACME-42")
  })

  it("fills on the first pointer click on a newly opened login without dismissing a notice or retrying", async () => {
    await seedAutofillVault()
    const page = await extension.context.newPage()
    try {
      await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
      await page.locator("#password").click()
      const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
      const login = roleWithText(menu, "menuitem", "target-alice@example.test")
      // The first actionable click must work, without a delay or a retry.
      await login.click({ timeout: 5000 })
      await expectInput(page.locator("#password"), "Targ3t!Strong#Pass99", 2500)
      expect(await page.locator("#username").inputValue()).toBe(
        "target-alice@example.test",
      )
    } finally {
      await page.close()
    }
  })

  it("discards a pointer click while the page moves the menu, then accepts one deliberate click", async () => {
    await seedAutofillVault()
    const page = await openForm()
    const password = page.locator("#password")
    await password.click()
    const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
    const row = roleWithText(menu, "menuitem", "target-alice@example.test")
    const ready = roleWithText(
      menu.locator('[aria-busy="false"]'),
      "menuitem",
      "target-alice@example.test",
    )
    await ready.waitFor({ timeout: 5000 })
    await password.evaluate((field) => {
      field.style.transform = "translateY(12px)"
    })
    const settling = menu.locator('[aria-busy="true"]')
    await settling.waitFor({ timeout: 3000 })
    // The user can read the accounts while the pointer guard still covers them.
    expect(await settling.locator('[data-slot="skeleton"]').count()).toBe(0)
    const box = await row.boundingBox()
    if (!box) throw new Error("Expected a measured row under the placeholder")
    const click = () =>
      page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    // Bypass Playwright's actionability checks to hit the placeholder itself.
    await click()
    await ready.waitFor({ timeout: 5000 })
    expect(await password.inputValue()).toBe("")
    expect(await page.locator("#username").inputValue()).toBe("")
    expect(await menu.getByRole("alert").count()).toBe(0)
    await click()
    await expectInput(password, "Targ3t!Strong#Pass99", 2500)
  })

  it("keeps the menu on a focused field that the page renders again, and fills the copy", async () => {
    await seedAutofillVault()
    for (const focusesCopy of [false, true]) {
      const page = await openForm()
      await page.locator("#password").click()
      const frame = page.locator('iframe[src*="inline-menu.html"]')
      await frame.waitFor({ timeout: 5000 })
      await frame.evaluate((element) => element.setAttribute("data-first", ""))
      await page.locator("#password").evaluate((field, focuses) => {
        const form = field.closest("form")
        if (!form) throw new Error("No form")
        const copy = document.createElement("template")
        copy.innerHTML = form.outerHTML
        form.replaceWith(copy.content)
        if (focuses) document.getElementById("password")?.focus()
      }, focusesCopy)
      // Longer than the delayed scan, after which a menu for a missing field would be gone.
      await page.waitForTimeout(500)
      await roleWithText(
        page.frameLocator("iframe[data-first]"),
        "menuitem",
        "target-alice@example.test",
      ).click({ timeout: 3000 })
      await expectInput(page.locator("#password"), "Targ3t!Strong#Pass99", 2500)
      await page.close()
    }
  })

  it("removes the field menu's account names when locked from elsewhere", async () => {
    await seedAutofillVault()
    const page = await openForm()
    await page.locator("#password").click()
    const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
    const row = roleWithText(menu, "menuitem", "target-alice@example.test")
    await row.waitFor({ timeout: 5000 })
    await extension.lockFromElsewhere()
    await row.waitFor({ state: "hidden", timeout: 5000 })
    expect(await page.locator("#password").inputValue()).toBe("")
  })

  it("narrows the menu to the usernames matching what the user types, and hides it when none does", async () => {
    await seedAutofillVault()
    const page = await openForm()
    const username = page.locator("#username")
    const frameSelector = `iframe[src*="chrome-extension://${extension.extensionId}/inline-menu.html"]`
    const menuFrame = page.frameLocator(frameSelector)
    const loginRows = roleWithText(menuFrame, "menuitem", "@example.test")
    const filterInput = menuFrame.getByPlaceholder("Filter logins…")

    await username.click()
    await filterInput.waitFor({ timeout: 10_000 })
    await expectCount(loginRows, 5)

    await username.pressSequentially("extra2")
    await expect
      .poll(() => loginRows.allInnerTexts())
      .toEqual([expect.stringContaining("extra2@example.test")])
    expect(await filterInput.count()).toBe(0)

    await username.press("x")
    await expect.poll(() => page.locator(frameSelector).isVisible()).toBe(false)
    expect(await page.locator(frameSelector).count()).toBe(1)
    await username.press("ArrowDown")
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.id))
      .toBe("username")

    await username.press("Backspace")
    await expect.poll(() => page.locator(frameSelector).isVisible()).toBe(true)
    await expectCount(loginRows, 1)

    await username.press("Escape")
    await expectCount(page.locator(frameSelector), 0)
    await username.press("Backspace")
    await expectCount(loginRows, 4)
    expect(await loginRows.filter({ hasText: "target-alice" }).count()).toBe(0)

    await username.press("ControlOrMeta+a")
    await username.press("Backspace")
    await filterInput.waitFor({ timeout: 5000 })
    await expectCount(loginRows, 5)
  })

  it("keeps the filter in view over a scrolling list, and marks only the filled login as last used", async () => {
    const sharedName = ["home assistant", "QNAP", "alist", "gitea", "New API"]
    const ciphers = [
      ...sharedName.map((name, index) => [
        "test-user",
        name,
        `shared-${index}`,
      ]),
      ["admin", "QNAP admin", "admin"],
      ["git", "QNAP git", "git"],
      ["backup", "QNAP backup", "backup"],
      ["guest", "QNAP guest", "guest"],
    ].map(([username = "", name = "", id = ""]) =>
      loginCipher(bitwarden, {
        id,
        name,
        username,
        password: `Pass-${id}`,
        uri: site.origin,
      }),
    )
    bitwarden.reset({ ciphers })
    await extension.seedBitwarden({ server: bitwarden })
    await extension.serviceWorker.evaluate(() =>
      chrome.storage.local.set({
        rankSiteLogins: true,
      }),
    )
    const page = await openForm()
    const frameSelector = `iframe[src*="chrome-extension://${extension.extensionId}/inline-menu.html"]`
    const menuFrame = page.frameLocator(frameSelector)
    const filterInput = menuFrame.getByPlaceholder("Filter logins…")
    const rows = menuFrame.getByRole("menuitem")

    await page.locator("#username").click()
    await filterInput.waitFor({ timeout: 10_000 })
    await filterInput.fill("home assistant")
    await expectCount(rows, 1)
    await clickOverlay(menuFrame, rows.first())
    await expectInput(page.locator("#password"), "Pass-shared-0")

    // The menu opens again on the password field after the user clears it.
    await page.locator("#password").fill("")
    await page.locator("#password").click()
    await filterInput.waitFor({ timeout: 10_000 })
    await expect.poll(() => rows.count()).toBe(ciphers.length)
    expect(await rows.first().textContent()).toContain(
      new URL(site.origin).hostname,
    )
    expect(await rows.first().textContent()).toContain("home assistant")
    expect(await rows.getByTitle("Last used").count()).toBe(1)

    const filterBefore = await filterInput.boundingBox()
    await menuFrame
      .locator('[data-slot="scroll-area-viewport"]')
      .evaluate((viewport) => {
        viewport.scrollTop = viewport.scrollHeight
      })
    const lastRow = rows.filter({ hasText: "QNAP guest" })
    await expect
      .poll(async () => {
        const row = await lastRow.boundingBox()
        const frame = await page.locator(frameSelector).boundingBox()
        return Boolean(
          row && frame && row.y + row.height <= frame.y + frame.height,
        )
      })
      .toBe(true)
    expect(await filterInput.boundingBox()).toEqual(filterBefore)
    expect(await exactText(rows, "Last used").count()).toBe(0)
    const other = await openForm()
    await other.locator("#username").click()
    const marked = other
      .frameLocator(frameSelector)
      .locator('[role="menuitem"]:has([title="Last used"])')
    await expectCount(marked, 1)
    expect(await marked.textContent()).toContain("home assistant")
    await saveShot(other.locator(frameSelector), "last-account", {
      animations: "allow",
    })
    await other.close()
  })

  it("keeps the account list scrollable on the roomier side of a field in a short frame", async () => {
    await seedAutofillVault(site.origin.replace("localhost", "127.0.0.1"))
    const page = await openForm("framed-sign-in")
    const outer = page.locator("#sign-in-frame")
    await outer.evaluate((element) => {
      element.setAttribute("width", "400")
      element.setAttribute("height", "280")
    })
    const form = page.frameLocator("#sign-in-frame")
    const field = form.locator("#sign-in-pass")
    await field.evaluate((element) => {
      element.style.cssText =
        "position:fixed;top:101px;left:31px;width:248px;height:46px;box-sizing:border-box"
    })
    await field.click()
    const frame = form.locator('iframe[src*="inline-menu.html"]')
    const menu = form.frameLocator('iframe[src*="inline-menu.html"]')
    const filter = menu.getByPlaceholder("Filter logins…")
    await filter.waitFor()
    const bounds = () =>
      frame.evaluate((element) => {
        const rect = element.getBoundingClientRect()
        return { top: rect.top, bottom: rect.bottom, height: rect.height }
      })
    await expect
      .poll(async () => (await bounds()).bottom)
      .toBeLessThanOrEqual(280)
    expect((await bounds()).top).toBeGreaterThan(101)
    await field.evaluate((element) => {
      element.style.top = "165px"
    })
    await expect.poll(async () => (await bounds()).bottom).toBeLessThan(180)
    expect((await bounds()).top).toBeGreaterThanOrEqual(0)

    await outer.evaluate((element) => element.setAttribute("height", "720"))
    await expect.poll(async () => (await bounds()).height).toBeGreaterThan(280)
    await outer.evaluate((element) => element.setAttribute("height", "280"))
    await expect.poll(async () => (await bounds()).bottom).toBeLessThan(180)

    const last = menu.getByRole("menuitem").last()
    const list = menu.locator('[data-slot="scroll-area-viewport"]')
    await expect
      .poll(() =>
        list.evaluate(
          (viewport) =>
            viewport.scrollHeight > viewport.clientHeight &&
            viewport.clientHeight > 0 &&
            viewport.getBoundingClientRect().bottom <= innerHeight,
        ),
      )
      .toBe(true)
    const filterBefore = await filter.boundingBox()
    await list.evaluate((viewport) => {
      viewport.scrollTop = viewport.scrollHeight
    })
    expect(await filter.boundingBox()).toEqual(filterBefore)
    expect(
      await last.evaluate((row) => {
        const rect = row.getBoundingClientRect()
        return rect.top >= 0 && rect.bottom <= innerHeight
      }),
    ).toBe(true)
    await clickOverlay(menu, last)
    await expect
      .poll(() => form.locator("#sign-in-user").inputValue())
      .toMatch(/@example\.test$/)
  })

  it.each([
    { where: "on the page", style: "" },
    { where: "fixed in the window", style: "position:fixed;top:320px" },
  ])(
    "lets the browser move the icon and the menu with a field $where",
    async ({ style }) => {
      await seedAutofillVault()
      const page = await openForm()
      const field = page.locator("#password")
      await field.evaluate((input, css) => {
        document.body.style.padding = "200px 0 3000px"
        input.style.cssText = css
      }, style)
      await field.click()
      await page.locator('iframe[src*="inline-menu.html"]').waitFor()

      // Read in the same task as the scroll, before any script could place the two again.
      const afterScroll = await page.evaluate(() => {
        const input = document.querySelector("#password")
        const menu = document.querySelector('iframe[src*="inline-menu.html"]')
        if (!input || !menu) throw new Error("The menu is not open")
        const distance = () =>
          menu.getBoundingClientRect().top - input.getBoundingClientRect().top
        const before = distance()
        scrollBy(0, 40)
        const { right, top, height } = input.getBoundingClientRect()
        const atIcon = document.elementFromPoint(right - 18, top + height / 2)
        return { menuMoved: distance() - before, atIcon: atIcon?.localName }
      })
      expect(afterScroll).toEqual({
        menuMoved: 0,
        atIcon: "keyward-field-icons",
      })
      await page.close()
    },
  )

  it("adds nothing to scroll to when the menu opens in the corner of a page", async () => {
    await seedAutofillVault()
    const page = await openForm()
    const field = page.locator("#password")
    await field.evaluate((input) => {
      input.style.cssText = "position:absolute;right:0;bottom:0;width:120px"
    })
    const scrollSize = () =>
      page.evaluate(() => {
        const { scrollWidth, scrollHeight } = document.documentElement
        return { scrollWidth, scrollHeight }
      })
    const before = await scrollSize()
    await field.click()
    await page
      .frameLocator('iframe[src*="inline-menu.html"]')
      .getByRole("menuitem")
      .first()
      .waitFor()
    expect(await scrollSize()).toEqual(before)
  })

  it("lines up a menu above its field on a page whose scrollbar takes space", async () => {
    const withScrollbars = await launchExtension({ showsScrollbars: true })
    try {
      bitwarden.reset()
      bitwarden.addLogin({
        username: "layout",
        password: "example",
        uri: site.origin,
      })
      await withScrollbars.seedBitwarden({ server: bitwarden })
      const page = await withScrollbars.context.newPage()
      await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
      const field = page.locator("#password")
      await field.evaluate((input) => {
        const style = document.createElement("style")
        style.textContent = "::-webkit-scrollbar { width: 40px }"
        document.head.append(style)
        input.style.cssText =
          "position:absolute;left:50%;bottom:20px;width:320px;box-sizing:border-box"
      })
      await field.click()
      const frame = page.locator('iframe[src*="inline-menu.html"]')
      await named(frame.contentFrame(), "menuitem", /layout/).waitFor()
      const fieldBox = await field.boundingBox()
      const frameBox = await frame.boundingBox()
      if (!fieldBox || !frameBox) throw new Error("The menu is not open")
      expect(frameBox.y).toBeLessThan(fieldBox.y)
      const shadowMargin = 8
      expect(frameBox.x + shadowMargin).toBeCloseTo(fieldBox.x, 0)
    } finally {
      await withScrollbars.close()
    }
  })

  /** Sends the page's content script a message as the background does, and resolves to its answer. */
  function sendToContentScript(
    page: Page,
    message: ContentMessage,
  ): Promise<unknown> {
    return extension.serviceWorker.evaluate(
      async ({ url, sent }) => {
        const { tabs } = chrome
        const tab = (await tabs.query({})).find((each) => each.url === url)
        if (tab?.id === undefined) throw new Error(`No tab shows ${url}`)
        return tabs.sendMessage(tab.id, sent, { frameId: 0 })
      },
      { url: page.url(), sent: { [CONTENT_MESSAGE]: 1, ...message } },
    )
  }

  /**
   * What the page's content script answers the background, which asks before it reads a password
   * the user must confirm, on whether a fill would find a password field.
   */
  const fillsPassword = (page: Page) =>
    sendToContentScript(page, { type: "fillsPassword" })

  /** A single login for the test site, and the row the menu lists it in. */
  async function seedOneLogin(page: Page) {
    resetWithLogin(bitwarden, {
      id: "two-step-login",
      name: "Two Step",
      username: "two-step@example.test",
      password: "TwoStep!Pass#2026",
      uri: site.origin,
    })
    await extension.seedBitwarden({ server: bitwarden })
    const menu = page.locator(
      `iframe[src*="chrome-extension://${extension.extensionId}/inline-menu.html"]`,
    )
    const row = roleWithText(
      menu.contentFrame(),
      "menuitem",
      "two-step@example.test",
    )
    return { menu, row }
  }

  it("finds no password field on the user name step of a two-step sign-in, and fills each step", async () => {
    const page = await extension.context.newPage()
    const { menu, row } = await seedOneLogin(page)

    // A form with both fields has a password field to fill while the menu is open on it.
    await page.goto(`${site.origin}/sign-in`, { waitUntil: "networkidle" })
    await page.locator("#sign-in-user").click()
    await row.waitFor({ timeout: 10_000 })
    expect(await fillsPassword(page)).toBe(true)

    await page.goto(`${site.origin}/two-step`, { waitUntil: "networkidle" })
    await page.locator("#two-step-user").click()
    await row.waitFor({ timeout: 10_000 })
    expect(await fillsPassword(page)).toBe(false)
    await clickOverlay(menu.contentFrame(), row)
    await expectInput(page.locator("#two-step-user"), "two-step@example.test")
    expect(await page.locator("#two-step-pass").inputValue()).toBe("")

    await page.locator("#two-step-next").click()
    await page.locator("#two-step-pass").click()
    await row.waitFor({ timeout: 10_000 })
    expect(await fillsPassword(page)).toBe(true)
    expect(await row.getByTitle("Last used").count()).toBe(1)
    await clickOverlay(menu.contentFrame(), row)
    await expectInput(page.locator("#two-step-pass"), "TwoStep!Pass#2026")
  })

  it("keeps Last used on the selected phone login when the first step inserts spaces", async () => {
    const phone = "+12025550123"
    await seedAutofillVault(site.origin, phone)
    const page = await extension.context.newPage()
    await page.route(`${site.origin}/phone-login`, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<form><input name="identifier" autocomplete="username"><button>Continue</button></form>
          <script>
            const form = document.querySelector("form")
            const user = form.querySelector("input")
            user.oninput = () => {
              if (user.value === "${phone}") user.value = "+1 202 555 0123"
            }
            form.onsubmit = event => {
              event.preventDefault()
              user.readOnly = true
              form.querySelector("button").remove()
              const password = document.createElement("input")
              password.type = "password"
              form.append(password)
            }
          </script>`,
      }),
    )
    await page.goto(`${site.origin}/phone-login`, { waitUntil: "networkidle" })
    const user = page.locator('[name="identifier"]')
    await user.click()
    const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
    const rows = menu.getByRole("menuitem")
    await clickOverlay(menu, rows.filter({ hasText: phone }))
    await expectInput(user, "+1 202 555 0123")
    await byRole(page, "button", "Continue").click()
    await page.locator('[type="password"]').click()
    await rows.filter({ hasText: phone }).waitFor({ timeout: 5000 })
    expect(await rows.first().textContent()).toContain(phone)
    expect(await rows.first().getByTitle("Last used").count()).toBe(1)
    expect(await rows.getByTitle("Last used").count()).toBe(1)
  })

  it("takes a login in two fills, as a vault that asks the user before it gives a password sends it", async () => {
    const page = await extension.context.newPage()
    const { menu, row } = await seedOneLogin(page)
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    // The other form of the page comes first among its fields with a password.
    await page.locator("#fail-user").click()
    await row.waitFor({ timeout: 10_000 })
    const fill = (password: string) =>
      sendToContentScript(page, {
        type: "fill",
        origin: site.origin,
        username: "two-step@example.test",
        password,
        fields: [],
        autoSubmit: false,
      })

    // The user name goes in while the user is asked for the password, and the menu closes.
    await fill("")
    await expectCount(menu, 0)
    expect(await page.locator("#fail-user").inputValue()).toBe(
      "two-step@example.test",
    )
    expect(await page.locator("#fail-pass").inputValue()).toBe("")

    // The password that follows goes into the form the user name went into.
    await fill("TwoStep!Pass#2026")
    expect(await page.locator("#fail-pass").inputValue()).toBe(
      "TwoStep!Pass#2026",
    )
    expect(await page.locator("#username").inputValue()).toBe("")
    expect(await page.locator("#password").inputValue()).toBe("")
  })

  it("detects and fills login inputs nested inside an open Shadow DOM custom element", async () => {
    await seedAutofillVault()
    const page = await openForm("shadow")

    // Playwright pierces open shadow DOM automatically with locator("#shadow-user").
    await page.locator("#shadow-user").click()
    const menuFrame = page.frameLocator(
      `iframe[src*="chrome-extension://${extension.extensionId}/inline-menu.html"]`,
    )
    const filterInput = menuFrame.getByPlaceholder("Filter logins…")
    await filterInput.waitFor({ timeout: 10_000 })
    await filterInput.fill("target-alice")

    const row = roleWithText(menuFrame, "menuitem", "target-alice@example.test")
    await row.waitFor({ timeout: 5000 })
    await clickOverlay(menuFrame, row)

    await expectInput(
      page.locator("#shadow-user"),
      "target-alice@example.test",
      5000,
    )
    expect(await page.locator("#shadow-pass").inputValue()).toBe(
      "Targ3t!Strong#Pass99",
    )
  })

  it("opens on the first click into a closed shadow root that the page attached late", async () => {
    await seedAutofillVault()
    const page = await openForm()
    const field = await page.evaluate(async () => {
      const host = document.createElement("div")
      document.body.replaceChildren(host)
      // Longer than the wait after which an element without a root is no longer watched.
      await new Promise((resolve) => setTimeout(resolve, 700))
      const root = host.attachShadow({ mode: "closed" })
      root.innerHTML = `<form><input name="username" autocomplete="username"><input type="password" name="password"></form>`
      const { x, y, width, height } =
        root.querySelector("input")?.getBoundingClientRect() ?? new DOMRect()
      return { x: x + width / 2, y: y + height / 2 }
    })
    await page.mouse.click(field.x, field.y)
    await roleWithText(
      page.frameLocator('iframe[src*="inline-menu.html"]'),
      "menuitem",
      "target-alice@example.test",
    ).waitFor({ timeout: 3000 })
  })

  it("fills a live 6-digit TOTP verification code into one-time-code fields", async () => {
    await seedAutofillVault()
    const page = await openForm("otp")

    await page.locator("#otp-code").click()
    const menuFrame = page.frameLocator(
      `iframe[src*="chrome-extension://${extension.extensionId}/inline-menu.html"]`,
    )
    const codeRow = roleWithText(
      menuFrame,
      "menuitem",
      "target-alice@example.test",
    )
    await codeRow.waitFor({ timeout: 10_000 })
    await clickOverlay(menuFrame, codeRow)

    await expect
      .poll(() => page.locator("#otp-code").inputValue(), { timeout: 5000 })
      .toMatch(/^\d{6}$/)
  })

  async function openKeyboardLogin(menuTrigger: "focus" | "click" = "focus") {
    resetWithLogin(bitwarden, {
      id: "kbd-login",
      name: "Keyboard Site",
      username: "kbd@example.test",
      password: "KbdPass!2026",
      uri: site.origin,
    })
    await extension.seedBitwarden({
      server: bitwarden,
      settings: { menuTrigger },
    })
    return openForm()
  }

  it("fills the focused login on ArrowDown and Enter", async () => {
    const page = await openKeyboardLogin()
    await page.locator("#username").click()
    const menuFrame = page.frameLocator(
      `iframe[src*="chrome-extension://${extension.extensionId}/inline-menu.html"]`,
    )
    const kbdRow = roleWithText(menuFrame, "menuitem", "kbd@example.test")
    await kbdRow.waitFor({ timeout: 10_000 })
    await page.keyboard.press("ArrowDown")
    await expectFocus(kbdRow)
    await clickOverlay(menuFrame, kbdRow, (row) => row.press("Enter"))

    await expectInput(page.locator("#username"), "kbd@example.test", 5000)
  })

  it("shows New login on ArrowDown after an empty lookup leaves the field alone", async () => {
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({ server: bitwarden })
    const emptyPage = await openForm()
    const username = emptyPage.locator("#username")
    await username.click()
    const emptyMenu = emptyPage.frameLocator(
      `iframe[src*="chrome-extension://${extension.extensionId}/inline-menu.html"]`,
    )
    await emptyMenu
      .locator('[role="menu"]')
      .first()
      .waitFor({ state: "attached" })
    await expect
      .poll(() => username.getAttribute("autocomplete"))
      .toBe("username")
    expect(await emptyMenu.owner().isVisible()).toBe(false)
    await emptyPage.keyboard.press("ArrowDown")
    await emptyMenu
      .getByRole("menu")
      .getByText("No logins for localhost")
      .waitFor({ timeout: 10_000 })
    await byRole(emptyMenu, "menuitem", "New login").waitFor({ timeout: 5000 })
  })

  it("opens the menu on its first row with ArrowDown, with the click trigger and after Escape", async () => {
    const page = await openKeyboardLogin("click")
    const frameSelector = `iframe[src*="chrome-extension://${extension.extensionId}/inline-menu.html"]`
    const menuFrame = page.frameLocator(frameSelector)
    const focusedRowText = () =>
      menuFrame
        .locator(":root")
        .evaluate(() =>
          document.activeElement?.getAttribute("role") === "menuitem"
            ? document.activeElement.textContent
            : null,
        )
        .catch(() => null)

    const username = page.locator("#username")
    await username.focus()
    await username.press("ArrowDown")
    await expect
      .poll(focusedRowText, { timeout: 10_000 })
      .toContain("kbd@example.test")

    await page.keyboard.press("Escape")
    await expectCount(page.locator(frameSelector), 0)
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.id))
      .toBe("username")

    await page.keyboard.press("ArrowDown")
    await expect
      .poll(focusedRowText, { timeout: 10_000 })
      .toContain("kbd@example.test")
    await clickOverlay(
      menuFrame,
      roleWithText(menuFrame, "menuitem", "kbd@example.test"),
      (row) => row.press("Enter"),
    )
    await expectInput(username, "kbd@example.test", 5000)
  })

  it("fills on Tab, ArrowDown and Enter at a practised pace, before the menu has settled for a click", async () => {
    const page = await openKeyboardLogin()

    // One attempt only: a notice for an early press would leave the fields empty.
    await page.keyboard.press("Tab")
    await page.waitForTimeout(300)
    await page.keyboard.press("ArrowDown")
    await page.waitForTimeout(250)
    await page.keyboard.press("Enter")
    await expectInput(page.locator("#password"), "KbdPass!2026", 5000)
    expect(await page.locator("#username").inputValue()).toBe(
      "kbd@example.test",
    )
  })

  it("remembers an explicit fill across tabs only while per-site ranking is enabled", async () => {
    await seedAutofillVault()
    const options = await extension.openExtensionPage("options.html#general")
    const toggle = byRole(
      options,
      "switch",
      "Prioritize frequently used logins on each site",
    )
    const change = async (enabled: boolean) => {
      await options.bringToFront()
      await toggle.click({ timeout: 5000 })
      await expect
        .poll(() => toggle.getAttribute("aria-checked"))
        .toBe(String(enabled))
    }
    const open = async () => {
      const page = await openForm()
      await page.locator("#username").click()
      const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
      const rows = roleWithText(menu, "menuitem", /@example\.test/)
      await rows.first().waitFor({ timeout: 5000 })
      return { page, menu, rows }
    }
    try {
      await change(true)
      const first = await open()
      const before = await first.rows.first().textContent()
      const selected = before?.includes("extra3@")
        ? "extra4@example.test"
        : "extra3@example.test"
      await clickOverlay(first.menu, first.rows.filter({ hasText: selected }))
      await expectInput(first.page.locator("#username"), selected)
      await first.page.close()
      const next = await open()
      expect(await next.rows.first().textContent()).toContain(selected)
      expect(await next.page.locator("#username").inputValue()).toBe("")
      await next.page.close()
      await change(false)
      await change(true)
      const cleared = await open()
      expect(await cleared.rows.first().textContent()).toEqual(before)
      await cleared.page.close()
    } finally {
      await options.close()
    }
  })

  async function setSignupAlias() {
    await extension.serviceWorker.evaluate(
      async (generatorChoices) => {
        await chrome.storage.local.set({ generatorChoices })
      },
      {
        username: {
          type: "plusEmail",
          email: "signup@example.test",
          includeNumber: true,
        },
      },
    )
  }

  it("configures forwarding in settings and creates one alias on explicit selection only", async () => {
    await seedAutofillVault()
    const requests: string[] = []
    const urls: string[] = []
    const server = http.createServer((request, response) => {
      requests.push(String(request.headers.authentication))
      urls.push(request.url ?? "")
      if (request.headers.authentication === "invalid-key") {
        response.writeHead(401)
        response.end()
        return
      }
      response.setHeader("content-type", "application/json")
      response.end(JSON.stringify({ email: "signup@alias.test" }))
    })
    const port = await listenOnLoopback(server)
    const options = await extension.openExtensionPage("options.html#email", {
      timeout: 5000,
    })
    const page = await extension.context.newPage()
    page.setDefaultTimeout(5000)
    try {
      await byRole(options, "button", "SimpleLogin").click()
      const apiKey = options.locator("#simplelogin-key")
      await options.locator("#simplelogin-url").fill(`http://127.0.0.1:${port}`)
      const includeWebsite = named(options, "switch", /Include the site/)
      expect(await includeWebsite.isChecked()).toBe(false)
      await apiKey.fill("invalid-key")
      await named(options, "switch", /Offer SimpleLogin/).waitFor()
      await options.reload({ waitUntil: "networkidle" })
      await byRole(options, "button", "SimpleLogin").click()
      await expectInput(apiKey, "invalid-key")
      await page.goto(`${site.origin}/signup`, { waitUntil: "networkidle" })
      await page.locator("#signup-user").click()
      const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
      const action = byRole(
        menu,
        "menuitem",
        "Create and fill a SimpleLogin alias",
      )
      await action.waitFor()
      expect(requests).toEqual([])
      await clickOverlay(menu, action)
      await menu.getByText(/Check your API key/).waitFor()
      expect(urls).toEqual(["/api/alias/random/new"])
      expect(await page.locator("#signup-user").inputValue()).toBe("")
      await page.keyboard.press("Escape")
      await options.bringToFront()
      await apiKey.fill("test-forward")
      await includeWebsite.click()
      await options.reload({ waitUntil: "networkidle" })
      await byRole(options, "button", "SimpleLogin").click()
      expect(await includeWebsite.isChecked()).toBe(true)
      await byRole(options, "button", "Plus addressing").click()
      await options
        .getByPlaceholder("name@example.com")
        .fill("demo@example.test")
      const preferred = byRole(options, "combobox", "Preferred for sign-ups")
      await preferred.click()
      await byRole(options, "option", "Plus addressing").click()
      await page.bringToFront()
      await page.locator("#new-pass").click()
      await page.locator("#signup-user").click()
      await menu.getByText(/demo\+.*@example.test/).waitFor()
      await clickOverlay(menu, byRole(menu, "menuitem", "Choose email alias"))
      await clickOverlay(menu, named(menu, "menuitem", "SimpleLogin"))
      await action.waitFor()
      expect(requests).toEqual(["invalid-key"])
      await clickOverlay(menu, action)
      await expectInput(page.locator("#signup-user"), "signup@alias.test")
      expect(await preferred.textContent()).toContain("Plus addressing")
      expect(requests).toEqual(["invalid-key", "test-forward"])
      expect(urls[1]).toBe(
        `/api/alias/random/new?hostname=${new URL(site.origin).hostname}`,
      )
      expect(await page.locator("#new-pass").inputValue()).toBe("")
      expect(await page.locator("#confirm-pass").inputValue()).toBe("")
    } finally {
      await options.close()
      await page.close()
      await new Promise((resolve) => server.close(resolve))
    }
  })

  it("switches alias choices for one field, keeping the default and ignoring hidden services", async () => {
    await seedAutofillVault()
    const options = await extension.openExtensionPage("options.html#email")
    const page = await extension.context.newPage()
    options.setDefaultTimeout(4500)
    page.setDefaultTimeout(4500)
    try {
      for (const [service, name] of [
        ["duckduckgo", "DuckDuckGo Email Protection"],
        ["simplelogin", "SimpleLogin"],
      ] as const) {
        await byRole(options, "button", name).click()
        await options.locator(`#${service}-key`).fill("dummy-only")
        await byRole(options, "switch", `Offer ${name} at sign-up`).waitFor()
      }
      await byRole(options, "button", "Catch-all domain").click()
      await named(options, "textbox", "Domain").fill("@mail.example")
      const preferred = byRole(options, "combobox", "Preferred for sign-ups")
      await expect.poll(() => preferred.textContent()).toContain("DuckDuckGo")
      await page.goto(`${site.origin}/signup`, { waitUntil: "networkidle" })
      const email = page.locator("#signup-user")
      const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
      const choose = byRole(menu, "menuitem", "Choose email alias")
      const click = (name: string) =>
        clickOverlay(menu, named(menu, "menuitem", name))
      await email.click()
      await menu.getByText(/Create and fill a DuckDuckGo alias/).waitFor()
      await clickOverlay(menu, choose)
      await click("SimpleLogin")
      await menu.getByText(/Create and fill a SimpleLogin alias/).waitFor()
      expect(await email.inputValue()).toBe("")
      await clickOverlay(menu, choose)
      await click("Catch-all domain")
      const alias = menu.locator(".font-mono").first()
      await alias.waitFor()
      const original = await alias.textContent()
      await click("Generate another alias")
      await expect.poll(() => alias.textContent()).not.toBe(original)
      const shown = await alias.textContent()
      if (!shown) throw new Error("Missing suggestion preview")
      expect(shown).toMatch(/@mail\.example$/)
      await clickOverlay(menu, named(menu, "menuitem", /Email alias/))
      await expectInput(email, shown)
      expect(await preferred.textContent()).toContain("DuckDuckGo")
      await options.bringToFront()
      await named(options, "switch", /Offer SimpleLogin/).click()
      await options.reload({ waitUntil: "networkidle" })
      await byRole(options, "button", "SimpleLogin").click()
      expect(await options.locator("#simplelogin-key").inputValue()).toBe(
        "dummy-only",
      )
      await page.bringToFront()
      await page.reload({ waitUntil: "networkidle" })
      await email.click()
      await menu.getByText(/Create and fill a DuckDuckGo alias/).waitFor()
      await clickOverlay(menu, choose)
      await menu.getByText("Catch-all domain").waitFor()
      expect(await menu.getByText("SimpleLogin").count()).toBe(0)
    } finally {
      await options.close()
      await page.close()
    }
  })

  it("previews, rerolls and fills only a registration username", async () => {
    await seedAutofillVault()
    await setSignupAlias()
    const page = await extension.context.newPage()
    page.setDefaultTimeout(5000)
    await page.goto(`${site.origin}/signup`, { waitUntil: "networkidle" })
    await page.locator("#new-pass").evaluate((field) => {
      field.insertAdjacentHTML(
        "beforebegin",
        '<input name="username" autocomplete="username">',
      )
    })
    const username = page.locator("input[name=username]")
    const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
    await username.click()
    const preview = menu.locator(".font-mono").first()
    await expect.poll(() => preview.textContent()).toMatch(/^[a-zA-Z]+\d{4}$/)
    const initial = await preview.textContent()
    await clickOverlay(
      menu,
      byRole(menu, "menuitem", "Generate another username"),
    )
    await expect.poll(() => preview.textContent()).not.toBe(initial)
    const picked = await preview.textContent()
    if (!picked) throw new Error("Missing suggestion preview")
    expect(await username.inputValue()).toBe("")
    await clickOverlay(menu, named(menu, "menuitem", /Random username/))
    await expectInput(username, picked)
    for (const selector of ["#new-pass", "#confirm-pass", "#signup-user"])
      expect(await page.locator(selector).inputValue()).toBe("")
  })

  it("keeps the suggestion and refresh control stable while replacing only the preview", async () => {
    await seedAutofillVault()
    const page = await extension.context.newPage()
    page.setDefaultTimeout(5000)
    await page.goto(`${site.origin}/signup`, { waitUntil: "networkidle" })
    await page.locator("#new-pass").click()
    const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
    const row = named(menu, "menuitem", /Use a strong password/)
    const refresh = byRole(menu, "menuitem", "Generate another password")
    const preview = row.locator(".font-mono")
    await expect.poll(() => preview.textContent()).not.toContain("••••")
    const observation = await row.evaluateHandle((button) => {
      const group = button.parentElement?.parentElement
      if (!group) throw new Error("Missing suggestion")
      const changes: string[] = []
      const observer = new MutationObserver((records) => {
        for (const record of records) changes.push(record.attributeName ?? "")
      })
      observer.observe(group, {
        subtree: true,
        attributeFilter: ["class", "disabled", "hidden"],
      })
      const top = button.getBoundingClientRect()
      const frames: boolean[] = []
      let frame = 0
      const measure = () => {
        const current = button.getBoundingClientRect()
        frames.push(
          button.isConnected &&
            top.height === current.height &&
            current.y === top.y &&
            getComputedStyle(button).visibility === "visible" &&
            !button.textContent?.includes("••••"),
        )
        frame = requestAnimationFrame(measure)
      }
      measure()
      return () => {
        cancelAnimationFrame(frame)
        observer.disconnect()
        return { changes, stable: frames.every(Boolean), count: frames.length }
      }
    })
    for (let i = 0; i < 3; i++) {
      const previous = await preview.textContent()
      await clickOverlay(menu, refresh)
      await expect.poll(() => preview.textContent()).not.toBe(previous)
    }
    const result = await observation.evaluate((stop) => stop())
    expect(result.count).toBeGreaterThan(1)
    expect(result.changes).toEqual([])
    expect(result.stable).toBe(true)
    const chosen = await preview.textContent()
    if (!chosen) throw new Error("Missing suggestion preview")
    await clickOverlay(menu, row)
    await expectInput(page.locator("#new-pass"), chosen)
  })

  it("offers a fresh password after a reset or reload but reuses the password on confirmation", async () => {
    await seedAutofillVault()
    await setSignupAlias()
    const page = await extension.context.newPage()
    page.setDefaultTimeout(5000)
    await page.goto(`${site.origin}/signup`, { waitUntil: "networkidle" })
    const password = page.locator("#new-pass")
    const confirmation = page.locator("#confirm-pass")
    const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
    const signup = named(menu, "menuitem", /Use a strong password/)
    const reuse = byRole(menu, "menuitem", "Fill same password")
    await password.click()
    await clickOverlay(menu, signup)
    const old = await password.inputValue()
    expect(old).not.toBe("")
    await confirmation.fill("")
    await reuse.waitFor()
    expect(await signup.count()).toBe(0)
    await clickOverlay(menu, reuse)
    await expectInput(confirmation, old)
    await page.locator("form").evaluate((form) => {
      if (form instanceof HTMLFormElement) form.reset()
    })
    await password.click()
    await signup.waitFor()
    expect(await reuse.count()).toBe(0)
    await clickOverlay(menu, signup)
    const next = await password.inputValue()
    expect(next).not.toBe(old)
    expect(next).not.toBe("")
    await page.reload({ waitUntil: "networkidle" })
    await password.click()
    await signup.waitFor()
    expect(await reuse.count()).toBe(0)
  })

  it("restores one field after reload, hides the used password, then discards all three fields", async () => {
    await seedAutofillVault()
    await setSignupAlias()
    const page = await extension.context.newPage()
    page.setDefaultTimeout(5000)
    try {
      const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
      const pick = async (name: RegExp) =>
        clickOverlay(menu, byRole(menu, "menuitem", name))
      const email = page.locator("#signup-user")
      const password = page.locator("#new-pass")
      const user = page.locator("#handle")
      const insert = async () =>
        password.evaluate((field) =>
          field.insertAdjacentHTML(
            "beforebegin",
            '<input id="handle" name="username" autocomplete="username">',
          ),
        )
      await page.goto(`${site.origin}/signup`, { waitUntil: "networkidle" })
      await insert()
      await email.click()
      await pick(/Email alias/)
      const address = await email.inputValue()
      expect(address).toContain("@example.test")
      await user.click()
      await pick(/Random username/)
      const username = await user.inputValue()
      expect(username).toBeTruthy()
      await password.click()
      await pick(/Use a strong password/)
      const original = await password.inputValue()
      expect(original).toBeTruthy()
      await page.reload({ waitUntil: "networkidle" })
      await insert()
      await email.click()
      await pick(/^Reuse /)
      expect(await email.inputValue()).toBe(address)
      expect(await password.inputValue()).toBe("")
      await user.click()
      await pick(/^Reuse /)
      expect(await user.inputValue()).toBe(username)
      await password.click()
      await menu.getByText("Recover previous password").waitFor()
      expect(await menu.locator("body").textContent()).not.toContain(original)
      await pick(/Recover previous password/)
      expect(await password.inputValue()).toBe(original)
      expect(await page.locator("#confirm-pass").inputValue()).toBe(original)
      await page.reload({ waitUntil: "networkidle" })
      await email.click()
      await pick(/Discard registration draft/)
      await menu.getByText(/^Reuse /).waitFor({ state: "hidden" })
      await password.click()
      await menu.getByText("Use a strong password").waitFor()
      expect(await menu.getByText("Recover previous password").count()).toBe(0)
    } finally {
      await page.close()
    }
  })
  it("keeps the password menu focused on passwords after a password-only fill", async () => {
    await seedAutofillVault()
    await setSignupAlias()
    const page = await extension.context.newPage()
    page.setDefaultTimeout(5000)
    await page.bringToFront()
    await page.goto(`${site.origin}/signup`, { waitUntil: "networkidle" })
    const password = page.locator("#new-pass")
    const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
    await password.click()
    await clickOverlay(menu, named(menu, "menuitem", /Use a strong password/))
    await expect.poll(() => password.inputValue()).not.toBe("")
    await menu.owner().waitFor({ state: "hidden" })
    const old = await password.inputValue()
    await password.press("ArrowDown")
    const replacement = byRole(menu, "menuitem", "Generate a new password")
    await replacement.waitFor()
    expect(
      await named(menu, "menuitem", /alias|Fill same password/i).count(),
    ).toBe(0)
    expect(await menu.getByText(old).count()).toBe(0)
    const confirmation = page.locator("#confirm-pass")
    expect(await confirmation.inputValue()).toBe(old)
    await clickOverlay(menu, replacement)
    await named(menu, "menuitem", /Use a strong password/).waitFor()
    expect(await named(menu, "menuitem", /alias/i).count()).toBe(0)
    expect(await page.locator("#signup-user").inputValue()).toBe("")
    expect(await password.inputValue()).toBe(old)
    await page.keyboard.press("Escape")
    await menu.owner().waitFor({ state: "hidden" })
    await confirmation.fill("")
    await clickOverlay(menu, byRole(menu, "menuitem", "Fill same password"))
    await expectInput(confirmation, old)
  })

  it("adapts the first preview, remembers a rule on request and fills a registration without submitting", async () => {
    await seedAutofillVault()
    await setSignupAlias()
    const page = await openForm("signup")
    await page.locator("#new-pass").evaluate((field) => {
      field.setAttribute("aria-describedby", "requirements")
      field.insertAdjacentHTML(
        "beforebegin",
        '<input name="username" autocomplete="username"><p id="requirements">8–16 characters. No symbols.</p>',
      )
    })
    const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
    await page.locator("#signup-user").click()
    await clickOverlay(menu, named(menu, "menuitem", /Email alias/))
    await expect
      .poll(() => page.locator("#signup-user").inputValue())
      .toMatch(/^signup\+[a-z0-9]{8}@example\.test$/)
    expect(await page.locator("#new-pass").inputValue()).toBe("")
    await page.locator("input[name=username]").click()
    await clickOverlay(menu, named(menu, "menuitem", /Random username/))
    await page.locator("#new-pass").click()
    const remember = byRole(menu, "menuitem", "Save rule · 16, no symbols")
    await remember.waitFor({ timeout: 5000 })
    const fill = named(menu, "menuitem", /Use a (strong|16-character) password/)
    await fill.waitFor({ timeout: 5000 })
    await saveShot(page.locator('iframe[src*="inline-menu.html"]'), "signup", {
      animations: "allow",
    })
    const preview = menu.locator(".font-mono").first()
    await expect.poll(() => preview.textContent()).toMatch(/^[a-zA-Z0-9]{16}$/)
    const initial = await preview.textContent()
    await clickOverlay(menu, remember)
    await remember.waitFor({ state: "detached", timeout: 5000 })
    await clickOverlay(menu, fill)
    await expect
      .poll(() => page.locator("#signup-user").inputValue(), { timeout: 5000 })
      .toMatch(/^signup\+[a-z0-9]{8}@example\.test$/)
    expect(await page.locator("input[name=username]").inputValue()).toMatch(
      /\d{4}$/,
    )
    const password = await page.locator("#new-pass").inputValue()
    expect(password).toBe(initial)
    expect(await page.locator("#confirm-pass").inputValue()).toBe(password)
    expect(await page.locator('iframe[src*="save-prompt.html"]').count()).toBe(
      0,
    )
    await page.locator("#submit-signup").click()
    await byRole(
      page.frameLocator('iframe[src*="save-prompt.html"]'),
      "heading",
      "Save this login?",
    ).waitFor({ timeout: 5000 })
  })

  it("suggests a password made with the options a site rule sets", async () => {
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({
      server: bitwarden,
      settings: {
        rules: [
          {
            id: "short",
            name: "Short passwords",
            behavior: {
              generator: {
                length: 14,
                upper: true,
                lower: true,
                digits: true,
                symbols: false,
                symbolSet: "!@#",
                minimumDigits: 1,
                minimumSymbols: 0,
                avoidAmbiguousCharacters: false,
              },
            },
          },
        ],
        sites: [{ site: "localhost", rules: ["short"], behavior: {} }],
      },
    })
    const page = await openForm("signup")
    await page.locator("#new-pass").click()
    const menuFrame = page.frameLocator(
      `iframe[src*="chrome-extension://${extension.extensionId}/inline-menu.html"]`,
    )
    const suggestRow = roleWithText(
      menuFrame,
      "menuitem",
      "Use a 14-character password",
    )
    await suggestRow.waitFor({ timeout: 10_000 })
    const visiblePreview = roleWithText(
      menuFrame.locator('[aria-busy="true"]'),
      "menuitem",
      /Use a 14-character password[A-Za-z0-9]{14}$/,
    )
    await visiblePreview.waitFor({ timeout: 3000 })
    const preview = await visiblePreview.textContent()
    await page.keyboard.press("Shift+Tab")
    await page.locator("#signup-user:focus").waitFor({ timeout: 3000 })
    await page.keyboard.press("Tab")
    await visiblePreview.waitFor({ timeout: 3000 })
    expect(await visiblePreview.textContent()).toBe(preview)
    expect(await menuFrame.locator('[data-slot="skeleton"]').count()).toBe(0)
    await clickOverlay(menuFrame, suggestRow)
    await expect
      .poll(() => page.locator("#new-pass").inputValue(), { timeout: 5000 })
      .toMatch(/^[A-Za-z0-9]{14}$/)
  })

  it("fills inside native showModal() dialogs and focus-trapped live ARIA modals", async () => {
    await seedAutofillVault()
    const page = await openForm("modal")

    // 1. Native <dialog>.showModal() top-layer: inline menu must be visible and clickable above the dialog.
    await page.locator("#open-native-dialog").click()
    await page.locator("#dialog-user").click()
    const menuFrame = page.frameLocator(
      `iframe[src*="chrome-extension://${extension.extensionId}/inline-menu.html"]`,
    )
    const loginRow = roleWithText(
      menuFrame,
      "menuitem",
      "target-alice@example.test",
    )
    await loginRow.waitFor({ timeout: 10_000 })
    await clickOverlay(menuFrame, loginRow)

    await expectInput(
      page.locator("#dialog-user"),
      "target-alice@example.test",
      5000,
    )
    expect(await page.locator("#dialog-pass").inputValue()).toBe(
      "Targ3t!Strong#Pass99",
    )
    await page.keyboard.press("Escape")

    // 2. ARIA modal with focus trap + live DOM ticker + autocomplete="new-password" only:
    // strong password suggestion must survive rescan and fill without being stolen by focus trap.
    await page.locator("#open-aria-modal").click()
    await page.locator("#aria-pass").click()
    const suggestRow = roleWithText(
      menuFrame,
      "menuitem",
      "Use a strong password",
    )
    await suggestRow.waitFor({ timeout: 10_000 })
    await clickOverlay(menuFrame, suggestRow)

    await expect
      .poll(() => page.locator("#aria-pass").inputValue(), { timeout: 5000 })
      .toMatch(/^.{12,}$/)
    expect(await page.locator("#aria-pass").getAttribute("autocomplete")).toBe(
      "new-password",
    )
  })
})
