import fs from "node:fs"
import path from "node:path"
import type { Frame, Locator, Page } from "playwright-core"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setLanguage, t } from "@/lib/i18n"
import * as common from "@/lib/i18n/messages/common"
import * as optionsMessages from "@/lib/i18n/messages/options"
import * as overlayMessages from "@/lib/i18n/messages/overlays"
import * as popupMessages from "@/lib/i18n/messages/popup"
import {
  clickOverlay,
  type ExtensionHarness,
  launchExtension,
  openPopupWindow,
  promptHeading,
} from "./harness"
import { documentLayoutFaults } from "./layout-faults"
import { type MockBitwardenServer, startMockBitwarden } from "./mock-bitwarden"
import { startTestSite, type TestSiteServer } from "./test-site"

/**
 * Walks the popup, the settings pages, the onboarding pages and the in-page overlays in each
 * language and theme, and fails on the layout faults `documentLayoutFaults` finds. With
 * KEYWARD_UI_SHOTS_DIR set, it also saves a screenshot of every view it checks, for review.
 */

const SHOTS_DIR = process.env.KEYWARD_UI_SHOTS_DIR
const WALK_TIMEOUT_MS = 240_000
const POPUP_WIDTH = 380
const POPUP_HEIGHT = 600

const catalogs = {
  en: {
    ...common.en,
    ...popupMessages.en,
    ...overlayMessages.en,
    ...optionsMessages.en,
  },
  "zh-CN": {
    ...common.zhCN,
    ...popupMessages.zhCN,
    ...overlayMessages.zhCN,
    ...optionsMessages.zhCN,
  },
}
type MessageKey = keyof typeof catalogs.en
type Language = keyof typeof catalogs

/**
 * Resolves in a document once it has drawn its latest changes, its fonts have loaded and its
 * animations that end, such as a view's fade-in, have ended. Endless ones, as a spinner's, are
 * left running. Passed to `evaluate`, so it uses nothing from this file.
 */
async function animationsEnded(): Promise<void> {
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  )
  await document.fonts.ready
  const ending = document
    .getAnimations()
    .filter(
      (animation) =>
        animation.effect?.getComputedTiming().endTime !==
        Number.POSITIVE_INFINITY,
    )
  await Promise.all(
    ending.map((animation) => animation.finished.catch(() => undefined)),
  )
}

/** Where the element starts and ends across the page, in pixels. */
async function edgesOf(element: Locator): Promise<number[]> {
  const box = await element.boundingBox()
  if (!box) throw new Error(`Not shown: ${element}`)
  return [box.x, box.x + box.width]
}

/** A message as a pattern that matches it with any value in its placeholders. */
function messagePattern(message: string): RegExp {
  const escaped = message.replace(/[.*+?^$()|[\]\\]/g, "\\$&")
  return new RegExp(escaped.replace(/\{\w+\}/g, ".+"))
}

const LONG_HOST =
  "a-very-long-subdomain-name-for-testing.internal-staging.example-company.co.uk"

/** The vault the walk shows: logins with long names, a TOTP login, a favorite in a folder, a note. */
function seedVault(bitwarden: MockBitwardenServer, origin: string) {
  const encrypted = (text: string) => bitwarden.encrypt(text) ?? ""
  const login = (
    id: string,
    name: string,
    username: string,
    password: string,
    uri: string,
    extra: Record<string, unknown> = {},
  ) => ({
    Id: id,
    Type: 1,
    Edit: true,
    Favorite: false,
    Reprompt: 0,
    Name: encrypted(name),
    Login: {
      Username: encrypted(username),
      Password: encrypted(password),
      Uris: [{ Uri: encrypted(uri), Match: null }],
      ...(extra.totp ? { Totp: encrypted(String(extra.totp)) } : {}),
    },
    ...(extra.folderId ? { FolderId: extra.folderId, Favorite: true } : {}),
  })
  bitwarden.reset({
    folders: [{ Id: "folder-work", Name: encrypted("Work") }],
    ciphers: [
      login(
        "login-portal",
        "Team portal",
        "alice@example.test",
        "Correct-Horse-9-Battery",
        origin,
        { totp: "JBSWY3DPEHPK3PXP" },
      ),
      login(
        "login-second",
        "Second account",
        "bob@example.test",
        "password1",
        origin,
      ),
      login(
        "login-long",
        "A very long login name for the internal staging environment portal of the company",
        "a.very.long.username.for.testing.overflow@example-company.co.uk",
        "Another-Long-Passw0rd!",
        origin,
      ),
      login(
        "login-github",
        "GitHub",
        "alice-gh",
        "password1",
        "https://github.com",
        { folderId: "folder-work" },
      ),
      {
        Id: "note-wifi",
        Type: 2,
        Edit: true,
        Favorite: false,
        Reprompt: 0,
        Name: encrypted("Wi-Fi at home"),
        Notes: encrypted("SSID: home\nPassword: hunter2"),
        SecureNote: { Type: 0 },
      },
    ],
  })
}

/** Site rules with every kind of site, a rule with a long name, and an equivalent domain group. */
function siteSettings(language: Language) {
  const ruleName =
    language === "en"
      ? "Work sites with a rather long rule name that wraps"
      : "工作网站，名称较长的一条规则用来检查换行"
  return {
    rules: [
      {
        id: "rule-work",
        name: ruleName,
        behavior: {
          autoSubmit: true,
          askSave: false,
          generator: {
            length: 14,
            upper: true,
            lower: true,
            digits: true,
            symbols: false,
            symbolSet: "!@#$%^*-_=+?",
            minimumDigits: 1,
            minimumSymbols: 0,
            avoidAmbiguousCharacters: false,
          },
        },
      },
    ],
    sites: [
      { site: "corp.example.com", rules: ["rule-work"], behavior: {} },
      {
        site: LONG_HOST,
        rules: ["rule-work"],
        behavior: { askUpdate: false, crossSiteFrames: false, httpAuth: false },
      },
      {
        site: "*-staging.example.net",
        rules: [],
        behavior: { enabled: false },
      },
      { site: "/^app-\\d+\\./", rules: [], behavior: { menuTrigger: "click" } },
    ],
    equivalentDomains: [["example.com", "example.net", LONG_HOST]],
  }
}

describe("E2E 07 — UI layout in each language and theme", () => {
  let bitwarden: MockBitwardenServer
  let site: TestSiteServer

  beforeAll(async () => {
    bitwarden = await startMockBitwarden({ email: "me@example.test" })
    site = await startTestSite()
  })

  afterAll(async () => {
    await bitwarden?.close()
    await site?.close()
  })

  it("finds each kind of layout fault it looks for, and none in clean boxes", async () => {
    const extension = await launchExtension()
    try {
      const page = await extension.context.newPage()
      await page.setViewportSize({ width: 400, height: 600 })
      await page.setContent(`<!doctype html>
        <body style="margin: 0">
          <div style="width: 100px">Alongwordthathasnowheretowrapinthisbox</div>
          <div style="width: 100px; overflow: hidden; white-space: nowrap">cut off at the edge of the box</div>
          <div style="width: 100px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis">ends in an ellipsis</div>
          <div style="width: 100px; border: 1px solid"><div style="width: 200px; height: 10px; background: gray"></div></div>
          <div style="width: 100px; border: 1px solid">fits in its box</div>
          <section style="width: 100px; overflow: hidden"><button style="width: 200px">Save</button></section>
          <ul style="width: 100px; height: 40px; overflow-y: auto"><li style="width: 200px">wide row</li></ul>
          <div class="overflow-x-auto" style="width: 100px; overflow-x: auto"><div style="width: 200px">wide table</div></div>
          <p style="position: absolute; top: 400px; left: 360px; width: 100px">past the edge</p>
          <p>Saved to {vault}</p>
        </body>`)
      const faults = await page.evaluate(documentLayoutFaults)
      expect(faults).toEqual([
        "the page scrolls sideways: 460px wide in a 400px window",
        `text spills out of its box: <div> "Alongwordthathasnowheretowrapinthisbox"`,
        `text is cut off without an ellipsis: <div> "cut off at the edge of the box"`,
        `sticks out of <div> "": <div> ""`,
        `cut off by <section> "Save": <button> "Save"`,
        `a list scrolls sideways: <ul> "wide row"`,
        `past the window's edge: <p> "past the edge"`,
        `stray text "{vault}"`,
      ])
    } finally {
      await extension.close()
    }
  })

  for (const [language, theme, narrow] of [
    ["en", "light", false],
    ["zh-CN", "dark", false],
    ["en", "dark", true],
    ["zh-CN", "light", true],
  ] as const) {
    it(
      `lays out every view in ${language} with the ${theme} theme`,
      async () => {
        const faults = await walk(language, theme, narrow)
        expect(faults).toEqual([])
      },
      WALK_TIMEOUT_MS,
    )
  }

  async function walk(
    language: Language,
    theme: "light" | "dark",
    narrow: boolean,
  ): Promise<string[]> {
    const faults: string[] = []
    const text = (key: MessageKey, params: Record<string, string> = {}) => {
      setLanguage(language)
      return t(key, params)
    }
    const shotsDir = SHOTS_DIR
      ? path.join(SHOTS_DIR, narrow ? `${language}-window` : language)
      : null
    if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true })

    /** Records the view's layout faults, and its screenshot when screenshots are kept. */
    const check = async (page: Page, view: string, frame?: Frame) => {
      await page.evaluate(animationsEnded)
      if (frame) await frame.evaluate(animationsEnded)
      const found = await (frame ?? page).evaluate(documentLayoutFaults)
      faults.push(...found.map((fault) => `${view}: ${fault}`))
      if (shotsDir)
        await page.screenshot({ path: path.join(shotsDir, `${view}.png`) })
    }

    const extension: ExtensionHarness = await launchExtension()
    extension.context.on("page", (opened) => {
      opened.on("console", (message) => {
        if (
          message.type() === "warning" &&
          message.text().startsWith("Blocked aria-hidden")
        )
          faults.push(`Focused element hidden on ${opened.url()}`)
      })
      opened.on("pageerror", (error) =>
        faults.push(`page error on ${opened.url()}: ${error.message}`),
      )
    })
    try {
      seedVault(bitwarden, site.origin)
      const vaultName = language === "en" ? "Personal" : "个人"
      await extension.seedBitwarden({
        server: bitwarden,
        name: vaultName,
        settings: { language, theme, ...siteSettings(language) },
      })

      await walkOverlays(extension, check, text)
      await walkPopup(extension, check, text, narrow)
      await walkSettings(extension, check, text, language, vaultName, narrow)

      // In compact mode, both labels and all copy actions must fit on a single line.
      await extension.seedBitwarden({
        server: bitwarden,
        name: vaultName,
        settings: { language, theme, density: "compact" },
      })
      const compact = await extension.openExtensionPage("popup.html")
      await compact.setViewportSize({
        width: POPUP_WIDTH,
        height: POPUP_HEIGHT,
      })
      await compact.getByText("alice@example.test").first().waitFor()
      await check(compact, "popup-compact")
      await compact.close()
      for (const [view, pagePath] of [
        ["welcome", "welcome.html"],
        ["connect-passwords", "connect-passwords.html"],
        ["sign-in", "options.html#onboard"],
      ] as const) {
        const opened = await extension.openExtensionPage(pagePath)
        await opened.setViewportSize({ width: 1100, height: 900 })
        await opened.getByRole("heading", { level: 1 }).waitFor()
        await check(opened, view)
        await opened.close()
      }
    } finally {
      await extension.close()
    }
    return faults
  }

  type Check = (page: Page, view: string, frame?: Frame) => Promise<void>
  type Text = (key: MessageKey, params?: Record<string, string>) => string

  /**
   * The frame of an in-page overlay, found by its page's path, once the page has sized it to its
   * content. A click on the overlay goes through `clickOverlay`, which waits for it to settle.
   */
  async function overlayFrame(page: Page, pagePath: string): Promise<Frame> {
    const frame = page
      .frames()
      .find((candidate) => candidate.url().includes(pagePath))
    if (!frame) throw new Error(`No ${pagePath} frame on ${page.url()}`)
    await frame.waitForFunction(
      () => document.documentElement.scrollHeight <= innerHeight,
    )
    return frame
  }

  async function walkOverlays(
    extension: ExtensionHarness,
    check: Check,
    text: Text,
  ) {
    const page = await extension.context.newPage()
    page.setDefaultTimeout(10_000)
    await page.setViewportSize({ width: 1100, height: 760 })
    const menu = page.frameLocator(`iframe[src*="inline-menu.html"]`)
    const prompt = page.frameLocator(`iframe[src*="save-prompt.html"]`)

    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await page.locator("#username").click()
    await menu.getByRole("menuitem").first().click({ trial: true })
    await check(
      page,
      "overlay-login-menu",
      await overlayFrame(page, "inline-menu.html"),
    )

    await page.goto(`${site.origin}/signup`, { waitUntil: "networkidle" })
    await page.locator("#signup-user").fill("new-person@example.test")
    await page.locator("#new-pass").click()
    const suggestion = menu
      .getByRole("menuitem")
      .filter({ hasText: text("overlay.menu.suggest") })
    const saved = menu.getByRole("menuitem", {
      name: text("overlay.menu.savedLogins"),
    })
    await saved.waitFor()
    await suggestion.click({ trial: true })
    expect(await menu.locator("[data-login-id]").count()).toBe(0)
    await check(
      page,
      "overlay-signup-suggestion",
      await overlayFrame(page, "inline-menu.html"),
    )
    await saved.click()
    await menu.locator("[data-login-id]").first().waitFor()
    await check(
      page,
      "overlay-signup-accounts",
      await overlayFrame(page, "inline-menu.html"),
    )
    await saved.click()
    await clickOverlay(menu, suggestion)
    const confirm = page.locator("#confirm-pass")
    await expect
      .poll(async () => (await confirm.inputValue()).length)
      .toBeGreaterThan(0)
    const generated = await page.locator("#new-pass").inputValue()
    await confirm.fill("")
    await confirm.click()
    const reuse = menu.getByRole("menuitem", {
      name: text("overlay.menu.reuse"),
    })
    await reuse.waitFor()
    expect((await reuse.textContent())?.includes(generated)).toBe(false)
    await check(
      page,
      "overlay-confirm-password",
      await overlayFrame(page, "inline-menu.html"),
    )
    await clickOverlay(menu, reuse)
    await expect
      .poll(async () => (await confirm.inputValue()) === generated)
      .toBe(true)
    await page.locator("#submit-signup").click()
    await promptHeading(prompt, text("overlay.prompt.saveTitle")).waitFor()
    await check(
      page,
      "overlay-save-prompt",
      await overlayFrame(page, "save-prompt.html"),
    )
    await clickOverlay(
      prompt,
      prompt.getByRole("button", { name: text("overlay.prompt.more") }),
    )
    await prompt
      .getByRole("combobox", { name: text("overlay.prompt.folder") })
      .waitFor()
    await check(
      page,
      "overlay-save-prompt-more",
      await overlayFrame(page, "save-prompt.html"),
    )

    // The popup lists the logins of the page that stays the active tab.
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
  }

  async function walkPopup(
    extension: ExtensionHarness,
    check: Check,
    text: Text,
    narrow: boolean,
  ) {
    let popup = await openPopupWindow(
      extension,
      narrow ? "popup.html?window=1" : "popup.html",
      POPUP_WIDTH,
      POPUP_HEIGHT,
    )
    popup.setDefaultTimeout(10_000)
    await popup.setViewportSize(
      narrow
        ? { width: 320, height: 520 }
        : { width: POPUP_WIDTH, height: POPUP_HEIGHT },
    )
    const back = () =>
      popup
        .getByRole("button", { name: text("popup.back") })
        .first()
        .click()
    const search = popup.getByPlaceholder(text("popup.main.search")).first()

    await popup.getByText("alice@example.test").first().waitFor()
    await check(popup, "popup-main")
    // Each action fits on its own even when the last one has wrapped to a second line.
    const toolbarRows = await popup
      .locator("footer > button")
      .evaluateAll(
        (buttons) =>
          new Set(buttons.map((button) => button.getBoundingClientRect().top))
            .size,
      )
    expect(toolbarRows).toBe(1)
    // Search shares the list's left edge and leaves room for the header actions.
    const [left, right] = await edgesOf(
      popup.locator("div:has(> [data-row])").first(),
    )
    const [searchLeft, searchRight] = await edgesOf(search)
    expect(searchLeft).toBe(left)
    expect(searchRight).toBeLessThan(right ?? 0)
    expect(searchRight).toBeLessThan(
      (await edgesOf(popup.locator("header button").first()))[0] ?? 0,
    )
    expect((await edgesOf(popup.locator("footer > button").last()))[1]).toBe(
      right,
    )

    // The slash shortcut returns from a row to search. In the search field it is plain text.
    await search.press("ArrowDown")
    expect(await popup.locator("[data-row]:focus").count()).toBe(1)
    await popup.keyboard.press("/")
    expect(
      await search.evaluate((input) => document.activeElement === input),
    ).toBe(true)
    await search.press("/")
    expect(await search.inputValue()).toBe("/")
    await search.press("Escape")
    expect(await search.inputValue()).toBe("")

    await popup
      .getByRole("button", { name: text("popup.main.allItems") })
      .click()
    await popup.getByText("Wi-Fi at home").waitFor()
    await popup
      .getByRole("button", { name: text("popup.main.thisSite") })
      .click()
    await popup.getByText("Wi-Fi at home").waitFor({ state: "detached" })

    await popup
      .getByRole("combobox", { name: text("popup.main.itemFilter") })
      .click()
    await popup.getByRole("option", { name: text("popup.main.all") }).click()
    const folders = popup.getByRole("button", {
      name: text("popup.folders.title"),
      exact: true,
    })
    await folders.click()
    await popup.getByRole("menuitemradio", { name: "Work" }).waitFor()
    await check(popup, "popup-all-items-filters")
    await popup.getByRole("menuitemradio", { name: "Work" }).click()
    await popup.getByText("Wi-Fi at home").waitFor({ state: "detached" })
    await popup.getByText("GitHub", { exact: true }).waitFor()
    await check(popup, "popup-folder")
    await popup.getByRole("button", { name: "Work", exact: true }).click()
    await popup
      .getByRole("menuitemradio", {
        name: text("popup.main.filter.allFolders"),
      })
      .click()

    await search.fill("zzzz-no-match")
    await popup.getByText(text("popup.main.noMatches")).waitFor()
    await check(popup, "popup-search-empty")
    await search.fill("")

    await popup.getByText("Team portal").first().click()
    await popup
      .getByRole("button", { name: text("popup.detail.edit") })
      .waitFor()
    await popup
      .getByRole("button", { name: text("popup.detail.showPassword") })
      .click()
    await popup
      .getByRole("button", { name: text("popup.detail.showCode") })
      .click()
    await check(popup, "popup-detail")
    await popup.getByRole("button", { name: text("popup.detail.more") }).click()
    await popup
      .getByRole("menuitem", {
        name: text("popup.detail.moveToTrash"),
        exact: true,
      })
      .click()
    await popup.getByRole("alertdialog").waitFor()
    await check(popup, "popup-confirm-delete")
    await popup.keyboard.press("Escape")
    await popup.getByRole("alertdialog").waitFor({ state: "detached" })
    await popup.getByRole("button", { name: text("popup.detail.edit") }).click()
    await popup.locator("#edit-name").waitFor()
    await check(popup, "popup-edit")
    await popup
      .getByRole("button", { name: text("popup.edit.cancel") })
      .first()
      .click()
    await popup
      .getByRole("button", { name: text("popup.detail.edit") })
      .waitFor()
    await back()

    await popup
      .getByText(/A very long login name/)
      .first()
      .click()
    await popup
      .getByRole("button", { name: text("popup.detail.edit") })
      .waitFor()
    await check(popup, "popup-detail-long-names")
    await popup.getByRole("button", { name: text("popup.detail.more") }).click()
    await popup
      .getByRole("menuitem", {
        name: text("popup.detail.moveToTrash"),
        exact: true,
      })
      .click()
    await popup.getByRole("alertdialog").waitFor()
    await check(popup, "popup-confirm-delete-long-name")
    await popup.keyboard.press("Escape")
    await popup.getByRole("alertdialog").waitFor({ state: "detached" })
    await back()

    await popup.getByRole("button", { name: text("popup.main.add") }).click()
    await popup.getByLabel(text("popup.add.site")).fill(LONG_HOST)
    await popup
      .getByRole("button", { name: text("popup.add.generate") })
      .click()
    await check(popup, "popup-add-login")
    await popup.getByRole("tab", { name: text("popup.add.note") }).click()
    await check(popup, "popup-add-note")
    await back()

    await popup
      .getByRole("button", { name: text("popup.generator.title") })
      .click()
    const generated = popup.getByTestId("generated-value")
    await generated.waitFor()
    await check(popup, "popup-generator-password")
    const length = popup.getByRole("spinbutton", {
      name: text("popup.generator.length"),
    })
    const maximum = Number(await length.getAttribute("max"))
    expect(maximum).toBeGreaterThan(0)
    await length.fill(String(maximum))
    await expect
      .poll(async () => (await generated.textContent())?.length)
      .toBe(maximum)
    await check(popup, "popup-generator-long")
    const preview = await generated.textContent()
    // A wrapped value must leave the last option reachable by scrolling the page.
    const lastOption = popup.getByRole("checkbox", {
      name: text("popup.generator.avoidAmbiguous"),
    })
    await lastOption.click({ trial: true })
    for (const [kind, view] of [
      ["popup.generator.kind.passphrase", "popup-generator-passphrase"],
      ["popup.generator.kind.username", "popup-generator-username"],
    ] as const) {
      const previous = await generated.textContent()
      await popup.getByRole("tab", { name: text(kind) }).click()
      await expect.poll(() => generated.textContent()).not.toBe(previous)
      await check(popup, view)
    }
    await popup
      .getByRole("button", { name: new RegExp(text("popup.history.title")) })
      .first()
      .click()
    await popup
      .locator("[data-entry]")
      .or(popup.getByText(text("popup.history.empty")))
      .first()
      .waitFor()
    await check(popup, "popup-generator-history")
    // The history goes back to the generator, and the generator to the list.
    await back()
    await generated.waitFor()
    await popup
      .getByRole("tab", {
        name: text("popup.generator.kind.password"),
        exact: true,
      })
      .click()
    await expect.poll(() => length.inputValue()).toBe(String(maximum))
    expect(await generated.textContent()).toBe(preview)
    if (!narrow) {
      const openedWindow = extension.context.waitForEvent("page", {
        timeout: 5000,
      })
      await popup.getByRole("button", { name: text("popup.popOut") }).click()
      const popped = await openedWindow
      await popped.getByTestId("generated-value").waitFor({ timeout: 5000 })
      expect(await popped.getByTestId("generated-value").textContent()).toBe(
        preview,
      )
      // Opening the separate window has dismissed the original toolbar popup.
      popup = popped
      popup.setDefaultTimeout(10_000)
      await popup.setViewportSize({ width: POPUP_WIDTH, height: POPUP_HEIGHT })
    }
    await back()

    await popup
      .getByRole("button", { name: text("popup.security.title") })
      .click()
    await popup
      .getByRole("heading", { name: text("popup.security.title") })
      .waitFor()
    await popup
      .getByRole("status")
      .filter({ hasText: text("common.loading") })
      .waitFor({ state: "detached" })
    await check(popup, "popup-security")
    const actions = popup
      .getByRole("button", { name: text("popup.detail.more") })
      .first()
    await actions.press("ArrowDown")
    await popup
      .getByRole("menuitem", { name: text("popup.security.checkBreach") })
      .waitFor({ timeout: 4000 })
    await check(popup, "popup-security-actions")
    await popup.keyboard.press("Escape")
    await expect
      .poll(() =>
        actions.evaluate((button) => document.activeElement === button),
      )
      .toBe(true)
    await back()

    await popup
      .getByRole("button", { name: text("popup.main.lockAll") })
      .click()
    await popup
      .getByText(text("popup.main.unlockBitwarden"), { exact: true })
      .waitFor()
    await check(popup, "popup-locked")
    await popup.close()
  }

  async function walkSettings(
    extension: ExtensionHarness,
    check: Check,
    text: Text,
    language: Language,
    vaultName: string,
    narrow: boolean,
  ) {
    const settings = await extension.openExtensionPage("options.html#vaults")
    settings.setDefaultTimeout(10_000)
    const titles = {
      vaults: "options.vaults.title",
      general: "options.general.title",
      email: "options.email.title",
      sites: "options.sites.title",
    } as const
    const open = async (hash: keyof typeof titles) => {
      await settings.goto(extension.extensionUrl(`options.html#${hash}`))
      await settings.reload()
      await settings
        .getByRole("heading", { level: 1, name: text(titles[hash]) })
        .waitFor()
      // The vaults page lists the accounts once the background names them.
      if (hash === "vaults")
        await settings.getByText(vaultName, { exact: true }).first().waitFor()
    }
    for (const width of narrow ? [400, 820] : [1100, 700]) {
      await settings.setViewportSize({ width, height: 900 })
      for (const hash of ["vaults", "general", "email", "sites"] as const) {
        await open(hash)
        await check(settings, `options-${hash}-${width}`)
        if (hash === "email") {
          await settings.getByRole("button", { name: "SimpleLogin" }).click()
          await settings.locator("#simplelogin-key").waitFor()
          await check(settings, `options-email-forwarding-${width}`)
        }
        if (hash === "general") {
          const shortcuts = settings.getByRole("button", {
            name: text("options.keys.shortcuts.title"),
          })
          const backup = settings.getByRole("button", {
            name: text("options.keys.file.title"),
          })
          await shortcuts.click()
          await settings
            .getByRole("button", {
              name: text("options.keys.shortcuts.change"),
            })
            .waitFor()
          await backup.click()
          await settings
            .getByRole("button", { name: text("options.keys.import.button") })
            .waitFor()
          await check(settings, `options-general-tools-${width}`)
        }
      }
    }
    await settings.setViewportSize({ width: 1100, height: 900 })
    await open("sites")

    const lookup = settings.getByRole("textbox", {
      name: text("options.sites.lookup.label"),
    })
    await lookup.fill(`https://login.${LONG_HOST}/`)
    await settings
      .getByRole("button", {
        name: messagePattern(text("options.sites.lookup.showGeneral")),
      })
      .click()
    await check(settings, "options-sites-lookup")
    await settings.setViewportSize({ width: 560, height: 900 })
    await check(settings, "options-sites-lookup-560")
    await settings.setViewportSize({ width: 1100, height: 900 })
    await lookup.fill("")

    await settings
      .getByRole("button", {
        name: text("options.sites.sites.edit", { site: LONG_HOST }),
      })
      .click()
    await settings.getByRole("dialog").waitFor()
    await check(settings, "options-site-dialog")
    await settings
      .getByRole("dialog")
      .getByRole("button", {
        name: new RegExp(`^${text("options.sites.item.generator")}`),
      })
      .click()
    await settings.getByRole("dialog").getByRole("slider").first().waitFor()
    await check(settings, "options-site-dialog-generator")
    await settings.keyboard.press("Escape")
    await settings.getByRole("dialog").waitFor({ state: "hidden" })

    await settings
      .getByRole("tab", { name: text("options.sites.rules.title") })
      .click()
    const ruleName = siteSettings(language).rules[0]?.name ?? ""
    await settings
      .getByRole("button", {
        name: text("options.sites.rules.edit", { rule: ruleName }),
      })
      .click()
    await settings.getByRole("dialog").waitFor()
    await check(settings, "options-rule-dialog")
    await settings.keyboard.press("Escape")
    await settings.getByRole("dialog").waitFor({ state: "hidden" })

    await settings
      .getByRole("tab", { name: text("options.sites.matching") })
      .click()
    // A group of equivalent domains is edited in place, in its own row.
    await settings
      .getByRole("button", { name: text("options.sites.domains.edit") })
      .click()
    await settings
      .getByPlaceholder(text("options.sites.domainDialog.placeholder"))
      .waitFor()
    await check(settings, "options-domains-editing")
    // Resizing with the last tab selected must not scroll the page sideways,
    // even while its selection indicator is still moving.
    await settings.setViewportSize({ width: 320, height: 760 })
    const overflow = await settings.evaluate(async () => {
      const root = document.documentElement
      let maximum = 0
      for (let frame = 0; frame < 4; frame++) {
        await new Promise(requestAnimationFrame)
        maximum = Math.max(maximum, root.scrollWidth - root.clientWidth)
      }
      return maximum
    })
    expect(overflow).toBe(0)
    await check(settings, "options-domains-editing-320")
    await settings.close()
  }
})
