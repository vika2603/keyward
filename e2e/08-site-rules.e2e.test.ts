import type { FrameLocator, Locator, Page } from "playwright-core"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import {
  COSE_ALG_ES256,
  createPasskeyCredential,
  toBase64Url,
} from "@/lib/passkeys/webauthn"
import { MatchType } from "@/lib/setting-values"
import type { Settings } from "@/lib/settings"
import type {
  SiteBehavior,
  SiteBehaviorKey,
  SiteEntry,
  SiteRule,
} from "@/lib/site-rules"
import {
  ABSENCE_WAIT_MS,
  clickOverlay,
  clickToClose,
  type ExtensionHarness,
  launchExtension,
  promptHeading,
  savePromptClosed,
} from "./harness"
import { documentLayoutFaults } from "./layout-faults"
import { type MockBitwardenServer, startMockBitwarden } from "./mock-bitwarden"
import { startTestSite, type TestSiteServer } from "./test-site"
import { seedTwoVaults, type TwoVaults } from "./two-vaults"

const VISIBLE_TIMEOUT_MS = 10_000

/** Where content/icons.ts draws the field icon: 24px square, its right edge 6px inside the field's. */
const ICON_SIZE = 24
const ICON_INSET = 6

const FIELD_ICONS = "keyward-field-icons"
const MENU_FRAME = 'iframe[src*="inline-menu.html"]'
const SAVE_PROMPT_FRAME = 'iframe[src*="save-prompt.html"]'
const SAVE_TITLE = "Save this login?"
const UPDATE_TITLE = "Update the saved password?"

const ALICE = { username: "alice@example.test", password: "Alice!Pass#2026" }
const NEW_LOGIN = { username: "new@example.test", password: "NewLogin!2026" }
const CHANGED_PASSWORD = "Changed!Pass#2026"
const PASSKEY_USER = "passkey-user@localhost"
const FIRST_VAULT_USER = "first@vault.test"
const SECOND_VAULT_USER = "second@vault.test"

const ASK_TO_UPDATE_RULE: SiteRule = {
  id: "ask-to-update",
  name: "Ask to update",
  behavior: { askUpdate: true },
}

const SHORT_PASSWORDS_RULE = {
  id: "short-passwords",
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
} satisfies SiteRule

/** The stored settings a case writes over the harness's defaults. */
type CaseSettings = Partial<Settings>

/** What a login cipher of the mock server holds. */
interface LoginSeed {
  id: string
  username: string
  password: string
  uri: string
  /** Passkeys encrypted for the server, as `encryptPasskey` gives them. */
  passkeys?: Record<string, unknown>[]
}

/**
 * One site setting checked on real pages: the control case runs without the setting, or with its
 * opposite value, and the rule case with it; each asserts what it sees, and the two differ.
 */
interface SiteRuleScenario {
  /** What the rule case shows that the control case does not. */
  difference: string
  control: () => Promise<void>
  rule: () => Promise<void>
  /** Runs the rule case first, where the control case leaves the browser in a state that hides the difference. */
  ruleCaseFirst?: boolean
}

function siteEntry(
  site: string,
  behavior: SiteBehavior,
  rules: string[] = [],
): SiteEntry {
  return { site, rules, behavior }
}

function loginCipher(
  server: MockBitwardenServer,
  login: LoginSeed,
): Record<string, unknown> {
  return {
    Id: login.id,
    Type: 1,
    Edit: true,
    Reprompt: 0,
    Name: server.encrypt(login.username),
    Login: {
      Username: server.encrypt(login.username),
      Password: server.encrypt(login.password),
      Uris: [{ Uri: server.encrypt(login.uri), Match: null }],
      Fido2Credentials: login.passkeys ?? null,
    },
  }
}

function menuOf(scope: Page | FrameLocator): FrameLocator {
  return scope.frameLocator(MENU_FRAME)
}

function menuRow(scope: Page | FrameLocator, text: string): Locator {
  return menuOf(scope).getByRole("menuitem").filter({ hasText: text })
}

function promptTitle(page: Page, title: string): Locator {
  return promptHeading(page.frameLocator(SAVE_PROMPT_FRAME), title)
}

/** How many field icon hosts and menus Keyward has put in the page or frame. */
async function keywardOverlaysIn(
  scope: Page | FrameLocator,
): Promise<{ fieldIcons: number; menus: number }> {
  return {
    fieldIcons: await scope.locator(FIELD_ICONS).count(),
    menus: await scope.locator(MENU_FRAME).count(),
  }
}

/**
 * Waits for the icon of the focused field to show, and returns the point at its middle. The icon
 * sits in a closed shadow root, so the page sees the point as its host element.
 */
async function fieldIconPoint(
  page: Page,
  field: Locator,
): Promise<{ x: number; y: number }> {
  const box = await field.boundingBox()
  if (!box) throw new Error("The field is not laid out")
  const point = {
    x: box.x + box.width - ICON_INSET - ICON_SIZE / 2,
    y: box.y + box.height / 2,
  }
  await expect
    .poll(
      () =>
        page.evaluate(
          ({ x, y }) => document.elementFromPoint(x, y)?.localName ?? null,
          point,
        ),
      { timeout: VISIBLE_TIMEOUT_MS },
    )
    .toBe(FIELD_ICONS)
  return point
}

async function submitNewLogin(page: Page): Promise<void> {
  await page.locator("#username").fill(NEW_LOGIN.username)
  await page.locator("#password").fill(NEW_LOGIN.password)
  await page.locator("#submit-ok").click()
}

async function changeAlicePassword(page: Page): Promise<void> {
  await page.locator("#cp-user").fill(ALICE.username)
  await page.locator("#cp-current").fill(ALICE.password)
  await page.locator("#cp-new").fill(CHANGED_PASSWORD)
  await page.locator("#cp-confirm").fill(CHANGED_PASSWORD)
  await page.locator("#submit-change-pw").click()
}

describe("E2E 08 — Site rules change what Keyward does on real pages", () => {
  let extension: ExtensionHarness
  let bitwarden: MockBitwardenServer
  let secondBitwarden: MockBitwardenServer
  let site: TestSiteServer

  beforeAll(async () => {
    bitwarden = await startMockBitwarden()
    secondBitwarden = await startMockBitwarden({
      email: "second@keyward.test",
      userId: "user-e2e-second",
    })
    site = await startTestSite()
    extension = await launchExtension()
  })

  afterAll(async () => {
    await extension?.close()
    await bitwarden?.close()
    await secondBitwarden?.close()
    await site?.close()
  })

  it("keeps focus in site and rule editors through menu teardown and returns it on Escape", async () => {
    await extension.clearStorage({
      language: "en",
      sites: [siteEntry("example.com", { askSave: false })],
      rules: [SHORT_PASSWORDS_RULE],
    })
    const page = await extension.openExtensionPage("options.html#sites")
    page.setDefaultTimeout(4000)
    try {
      // Chrome may report this only in extension errors. Also observe the actual
      // focus transitions, including brief ones during opening and closing.
      const hidden = await page.evaluateHandle(() => {
        const faults: string[] = []
        const check = () => {
          const active = document.activeElement
          if (active?.closest('[aria-hidden="true"]'))
            faults.push(active.localName)
        }
        document.addEventListener("focusin", check)
        new MutationObserver(check).observe(document.body, {
          attributes: true,
          attributeFilter: ["aria-hidden"],
          subtree: true,
        })
        return faults
      })
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true })
      const focused = (el: Locator) =>
        el.evaluate((node) => node === document.activeElement)
      async function checkEditor(opener: Locator) {
        const dialog = page.getByRole("dialog")
        await dialog.waitFor()
        await page
          .locator('[data-slot="dropdown-menu-content"]')
          .waitFor({ state: "detached" })
        await expect
          .poll(() => focused(dialog.getByRole("textbox").first()))
          .toBe(true)
        await page.keyboard.press("Escape")
        await page
          .locator('[data-slot="dialog-content"]')
          .waitFor({ state: "detached" })
        await expect.poll(() => focused(opener)).toBe(true)
        expect(await hidden.jsonValue()).toEqual([])
      }
      const add = button("Add site")
      await add.click()
      await checkEditor(add)
      for (const [name, action] of [
        ["example.com", "Edit"],
        [SHORT_PASSWORDS_RULE.name, "Edit"],
        [SHORT_PASSWORDS_RULE.name, "Duplicate"],
      ] as const) {
        if (name !== "example.com")
          await page.getByRole("tab", { name: "Shared rules" }).click()
        const more = button(`Actions for ${name}`)
        const item = page.getByRole("menuitem", { name: action, exact: true })
        await more.click()
        await item.click()
        await checkEditor(more)
        await more.press("Enter")
        await item.press("Enter")
        await checkEditor(more)
        // A subsequent menu dismissal with no editor still returns to the row.
        await more.press("Enter")
        await item.waitFor()
        await page.keyboard.press("Escape")
        await page
          .locator('[data-slot="dropdown-menu-content"]')
          .waitFor({ state: "detached" })
        await expect.poll(() => focused(more)).toBe(true)
      }
    } finally {
      await page.close()
    }
  })

  it("keeps adding domains local until the group is explicitly saved", async () => {
    await extension.clearStorage({ language: "en" })
    const page = await extension.openExtensionPage("options.html#sites")
    page.setDefaultTimeout(4500)
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true })
    const domain = page.getByRole("textbox", {
      name: "Equivalent domains",
      exact: true,
    })
    const group = page.locator("[data-domain-group]")
    try {
      await page.setViewportSize({ width: 380, height: 760 })
      await page.getByRole("tab", { name: "Domain matching" }).click()
      await button("Add group").click()
      expect(await button("Add group").count()).toBe(0)
      await domain.fill("alpha.example")
      await button("Add to list").click()
      expect(
        await domain.evaluate((field) => field === document.activeElement),
      ).toBe(true)
      expect(await button("Save group").isDisabled()).toBe(true)
      await domain.fill("beta.example")
      await domain.press("Enter")
      expect(await button("Save group").isEnabled()).toBe(true)
      await button("Cancel").click()
      expect(await group.count()).toBe(0)
      await button("Add group").click()
      await domain.fill("alpha.example, beta.example, bad!")
      await button("Save group").click()
      expect(await domain.inputValue()).toBe("bad!")
      expect(await group.count()).toBe(0)
      await domain.press("Escape")
      expect(await domain.inputValue()).toBe("")
      expect(await button("Save group").isEnabled()).toBe(true)
      await domain.fill("gamma.example")
      expect(await page.evaluate(documentLayoutFaults)).toEqual([])
      if (process.env.KEYWARD_UI_SHOTS_DIR)
        await page.screenshot({
          path: `${process.env.KEYWARD_UI_SHOTS_DIR}/domain-group-editor.png`,
          animations: "disabled",
        })
      await button("Save group").click()
      await group.waitFor()
      await page.reload()
      await page.getByRole("tab", { name: "Domain matching" }).click()
      await group.waitFor()
      for (const value of ["alpha.example", "beta.example", "gamma.example"])
        expect(await group.textContent()).toContain(value)
      await button("Add group").click()
      const edit = button("Edit this group of equivalent domains")
      expect(await edit.isDisabled()).toBe(true)
      await button("Cancel").click()
      expect(await edit.isEnabled()).toBe(true)
    } finally {
      await page.close()
    }
  })

  it("edits site chips, adds independent sites and never replaces another listed host", async () => {
    const linked = (host: string) =>
      siteEntry(host, { autoSubmit: true }, ["work"])
    const untouched = siteEntry("other.example", { askSave: false })
    await extension.clearStorage({
      language: "zh-CN",
      theme: "dark",
      sites: [linked("github.com"), untouched],
      rules: [{ id: "work", name: "工作账号", behavior: { askUpdate: false } }],
    })
    const page = await extension.openExtensionPage("options.html#sites")
    page.setDefaultTimeout(4500)
    const dialog = page.getByRole("dialog")
    const button = (name: string) =>
      dialog.getByRole("button", { name, exact: true })
    const input = dialog.getByRole("textbox", { name: "网站", exact: true })
    const snapshot = async (name: string) => {
      expect(await page.evaluate(documentLayoutFaults)).toEqual([])
      if (process.env.KEYWARD_UI_SHOTS_DIR)
        await dialog.screenshot({
          path: `${process.env.KEYWARD_UI_SHOTS_DIR}/${name}.png`,
          animations: "disabled",
        })
    }
    try {
      await page.setViewportSize({ width: 1080, height: 900 })
      await page
        .getByRole("button", { name: "编辑 github.com", exact: true })
        .click()
      await button("移除 github.com").waitFor()
      expect(await input.inputValue()).toBe("")
      await input.fill("other.example")
      await button("保存").click()
      await dialog
        .getByRole("alert")
        .filter({ hasText: /other.example/ })
        .waitFor()
      expect(await button("保存").isDisabled()).toBe(true)
      await button("移除 other.example").click()
      await input.fill("https://docs.github.com/a, github.com *.example.net")
      await input.press("Enter")
      await button("移除 docs.github.com").waitFor()
      await snapshot("sites-edit-multiple")
      await button("编辑 docs.github.com").click()
      const edit = dialog.getByRole("textbox", { name: "编辑 docs.github.com" })
      await edit.fill("wrong.example")
      await edit.press("Escape")
      await button("编辑 docs.github.com").click()
      await edit.fill("api.github.com")
      await edit.press("Enter")
      await button("移除 *.example.net").click()
      await input.fill("login.example.org")
      await button("保存").click()
      await dialog.waitFor({ state: "hidden" })
      await page.reload()
      await page.getByRole("button", { name: "编辑 api.github.com" }).waitFor()
      const saved = await extension.serviceWorker.evaluate(async () => {
        const { storage } = (
          globalThis as unknown as { chrome: typeof browser }
        ).chrome
        const { settings } = (await storage.local.get("settings")) as {
          settings: Settings
        }
        return settings.sites
      })
      expect(saved).toHaveLength(4)
      expect(saved).toEqual(
        expect.arrayContaining([
          linked("github.com"),
          linked("api.github.com"),
          linked("login.example.org"),
          untouched,
        ]),
      )
      await page.getByRole("button", { name: "编辑 github.com" }).click()
      await button("移除 github.com").click()
      expect(await button("保存").isDisabled()).toBe(true)
      await button("取消").click()
      await dialog.waitFor({ state: "detached" })
      await page.getByRole("tab", { name: "共享规则", exact: true }).click()
      await page.getByRole("button", { name: /^编辑规则\s*工作账号$/ }).click()
      const picker = dialog.getByText("选择已有网站")
      await picker.waitFor()
      await page.mouse.move(0, 0)
      await snapshot("sites-rule-picker")
      await picker.press("Enter")
      await dialog.getByRole("checkbox", { name: "other.example" }).waitFor()
      await snapshot("sites-rule-expanded")
      await picker.press("Space")
      await dialog
        .getByRole("checkbox", { name: "other.example" })
        .waitFor({ state: "hidden" })
    } finally {
      await page.close()
    }
  })

  it("edits general settings without creating a wildcard or replacing explicit site and shared settings", async () => {
    await extension.clearStorage({
      language: "zh-CN",
      appleEnabled: true,
      sites: [
        {
          site: "github.com",
          rules: [SHORT_PASSWORDS_RULE.id],
          behavior: { autoSubmit: false },
        },
      ],
      rules: [SHORT_PASSWORDS_RULE],
    })
    const page = await extension.openExtensionPage("options.html#sites")
    page.setDefaultTimeout(4500)
    await page.setViewportSize({ width: 1120, height: 800 })
    const shot = async (name: string) => {
      expect(await page.evaluate(documentLayoutFaults)).toEqual([])
      if (process.env.KEYWARD_UI_SHOTS_DIR)
        await page.screenshot({
          path: `${process.env.KEYWARD_UI_SHOTS_DIR}/${name}.png`,
          fullPage: name.startsWith("defaults"),
          animations: "disabled",
        })
    }
    const dialog = page.getByRole("dialog", { name: "生成密码" })
    const length = dialog.getByRole("spinbutton", { name: "长度" })
    const lookup = page.getByRole("textbox", { name: "网址", exact: true })
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true })
    try {
      const general = page.getByRole("link", { name: "通用设置" })
      const sites = page.getByRole("link", { name: "站点规则" })
      await lookup.waitFor()
      expect(
        await page
          .getByRole("main")
          .getByText(/默认规则|通用设置/)
          .count(),
      ).toBe(0)
      await shot("sites")
      await button("添加网站").click()
      const addSite = page.getByRole("dialog", { name: "添加网站" })
      await addSite.getByRole("textbox").fill("*")
      await addSite.getByText(/请前往「通用设置」/).waitFor()
      await addSite.getByRole("textbox").press("Enter")
      expect(await addSite.getByRole("textbox").inputValue()).toBe("*")
      await addSite.getByRole("button", { name: "取消" }).click()
      await general.click()
      const generator = page.getByRole("button", { name: /^生成密码:/ })
      const submitSwitch = page.getByRole("switch", { name: "填充后自动提交" })
      const enabled = page.getByRole("switch", { name: "默认启用 Keyward" })
      const match = page.getByRole("combobox", { name: "默认匹配方式" })
      const target = page.getByRole("combobox", { name: "新登录默认保存到" })
      await generator.waitFor()
      await target.waitFor()
      await page.mouse.move(0, 0)
      expect(
        await page
          .getByRole("main")
          .getByRole("heading", { level: 2 })
          .allTextContents(),
      ).toEqual([
        "外观",
        "诊断日志",
        "网站默认设置",
        "自动填充",
        "保存",
        "浏览器与剪贴板",
      ])
      await shot("defaults")
      await page.emulateMedia({ colorScheme: "dark" })
      await shot("defaults-dark")
      await page.emulateMedia({ colorScheme: "light" })
      for (const control of [submitSwitch, match, target]) {
        const row = control.locator(
          "xpath=ancestor::div[contains(@class,'justify-between')][1]",
        )
        await row.click({ position: { x: 315, y: 12 } })
        expect(await page.getByRole("listbox").count()).toBe(0)
      }
      expect(await submitSwitch.isChecked()).toBe(false)
      await enabled.click()
      await expect.poll(() => enabled.isChecked()).toBe(false)
      await page.reload()
      await expect.poll(() => enabled.isChecked()).toBe(false)
      await enabled.press("Space")
      await expect.poll(() => enabled.isChecked()).toBe(true)
      await match.click()
      await page.getByRole("option", { name: "主机名", exact: true }).click()
      await submitSwitch.click()
      await target.click()
      await shot("vault-picker")
      await page.getByRole("option", { name: "Passwords", exact: true }).click()
      await button("条目来源: 全部").click()
      expect(
        await page
          .getByRole("menuitemcheckbox", { name: "全部", exact: true })
          .isChecked(),
      ).toBe(true)
      await page.getByRole("menuitemcheckbox", { name: "Passwords" }).click()
      await page.keyboard.press("Escape")
      await generator.click()
      await length.waitFor()
      const avoid = dialog.getByRole("checkbox", { name: "避免易混淆的字符" })
      const avoidLabel = dialog.getByText("避免易混淆的字符", { exact: true })
      await avoidLabel.locator("..").click()
      expect(await avoid.isChecked()).toBe(false)
      await avoidLabel.click()
      expect(await avoid.isChecked()).toBe(true)
      await avoidLabel.click()
      const symbols = dialog.getByLabel("符号集", { exact: true })
      const previousSymbols = await symbols.inputValue()
      await symbols.fill("   ")
      expect(await button("保存").isDisabled()).toBe(true)
      expect(await symbols.getAttribute("aria-invalid")).toBe("true")
      await symbols.fill(previousSymbols)
      await length.fill("32")
      await shot("password")
      await button("保存").click()
      await dialog.waitFor({ state: "hidden" })
      await page.reload()
      await button("生成密码: 32 位").waitFor()
      await button("条目来源: Passwords").waitFor()
      expect(await match.textContent()).toContain("主机名")
      expect(await target.textContent()).toContain("Passwords")
      expect(await submitSwitch.isChecked()).toBe(true)
      await sites.click()
      await lookup.waitFor()
      expect(
        await page.getByRole("listitem", { name: "*", exact: true }).count(),
      ).toBe(0)
      await lookup.fill("https://example.com/login?redirect=local")
      await page.getByRole("button", { name: /项沿用通用设置/ }).click()
      await page.getByText("32 位", { exact: true }).waitFor()
      const submit = page
        .getByText("填充后自动提交", { exact: true })
        .locator("..")
      expect(await submit.textContent()).toContain("开")
      await page.getByText("Passwords", { exact: true }).first().waitFor()
      expect(
        await page
          .getByRole("button", { name: /编辑默认规则|编辑通用设置/ })
          .count(),
      ).toBe(0)
      await shot("lookup")
      await general.click()
      await generator.click()
      await button("恢复密码生成初始设置").click()
      expect(await length.inputValue()).toBe("20")
      await button("取消").click()
      await dialog.waitFor({ state: "hidden" })
      await button("生成密码: 32 位").waitFor()
      await sites.click()
      await page.getByText("32 位", { exact: true }).waitFor()
      expect(await lookup.inputValue()).toBe("example.com")
      const fixes = page.getByRole("switch", { name: "内置字段适配" })
      expect(await fixes.count()).toBe(0)
      await lookup.fill("github.com")
      await expect.poll(() => fixes.isChecked()).toBe(true)
      await fixes.click()
      await expect.poll(() => fixes.isChecked()).toBe(false)
      await lookup.fill("docs.github.com")
      await expect.poll(() => fixes.isChecked()).toBe(true)
      await lookup.fill("github.com")
      await expect.poll(() => fixes.isChecked()).toBe(false)
      await fixes.press("Space")
      await expect.poll(() => fixes.isChecked()).toBe(true)
      await page.getByText("14 位 · 无符号", { exact: true }).waitFor()
      expect(await submit.textContent()).toContain("关")
      await shot("overrides")
      await page.setViewportSize({ width: 560, height: 460 })
      await page.emulateMedia({ colorScheme: "dark" })
      await general.click()
      await generator.click()
      await button("恢复密码生成初始设置").click()
      await shot("reset")
      await button("保存").click()
      await dialog.waitFor({ state: "hidden" })
      await sites.click()
      await lookup.waitFor()
      expect(await lookup.inputValue()).toBe("github.com")
      await lookup.fill("example.com")
      await page.getByText("20 位", { exact: true }).waitFor()
      expect(await submit.textContent()).toContain("开")
    } finally {
      await page.close()
    }
  })

  it("removes the current site override from the generator and returns to its shared rule", async () => {
    const host = "login.example.localhost"
    await seedVault([], {
      rules: [SHORT_PASSWORDS_RULE],
      sites: [
        {
          site: host,
          rules: [SHORT_PASSWORDS_RULE.id],
          behavior: {
            askSave: false,
            generator: {
              ...SHORT_PASSWORDS_RULE.behavior.generator,
              length: 25,
            },
          },
        },
      ],
    })
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(5000)
    const page = await openPage("/login", host)
    try {
      await popup.setViewportSize({ width: 380, height: 600 })
      await page.bringToFront()
      await popup
        .getByRole("button", { name: "Generator", exact: true })
        .click()
      const length = popup.getByRole("spinbutton", { name: "Length" })
      await expect.poll(() => length.inputValue()).toBe("25")
      const menu = popup.getByRole("button", {
        name: `Password rules for ${host}`,
      })
      await menu.click()
      const inherit = popup.getByRole("menuitem", {
        name: "Remove site override",
      })
      await inherit.waitFor()
      if (process.env.KEYWARD_UI_SHOTS_DIR)
        await popup.screenshot({
          path: `${process.env.KEYWARD_UI_SHOTS_DIR}/inherit.png`,
          animations: "disabled",
        })
      await inherit.click()
      await expect.poll(() => length.inputValue()).toBe("14")
      await popup
        .locator('[data-slot="dropdown-menu-content"]')
        .waitFor({ state: "detached" })
      await menu.click()
      const reopened = popup.getByRole("menu")
      await reopened
        .getByRole("menuitem", { name: "Save for this site" })
        .waitFor()
      await expect.poll(() => menu.getAttribute("aria-expanded")).toBe("true")
      if (process.env.KEYWARD_UI_SHOTS_DIR)
        await popup.screenshot({
          path: `${process.env.KEYWARD_UI_SHOTS_DIR}/inherited.png`,
          animations: "disabled",
        })
      expect(await reopened.textContent()).toContain(SHORT_PASSWORDS_RULE.name)
      expect(await inherit.count()).toBe(0)
    } finally {
      await popup.close()
      await page.close()
    }
  })

  it("resolves an equal wildcard conflict only on confirmation and keeps the order after reload", async () => {
    await extension.clearStorage({
      language: "zh-CN",
      sites: ["a*.example.com", "*b.example.com"].map((pattern, index) => ({
        site: pattern,
        rules: [],
        behavior: {
          generator: {
            ...SHORT_PASSWORDS_RULE.behavior.generator,
            length: index ? 24 : 16,
          },
        },
      })),
    })
    const page = await extension.openExtensionPage(
      "options.html#sites?host=ab.example.com",
    )
    page.setDefaultTimeout(4500)
    try {
      const expand = page.getByRole("button", { name: "生成密码的规则优先级" })
      const prefer = page
        .getByRole("group", { name: "已被覆盖" })
        .getByRole("button", { name: "优先使用" })
      await expand.click()
      expect(await page.evaluate(documentLayoutFaults)).toEqual([])
      if (process.env.KEYWARD_UI_SHOTS_DIR)
        await page.screenshot({
          path: `${process.env.KEYWARD_UI_SHOTS_DIR}/tie.png`,
          animations: "disabled",
        })
      await prefer.click()
      const confirmation = page.getByRole("alertdialog")
      await confirmation.waitFor()
      await page.keyboard.press("Escape")
      await confirmation.waitFor({ state: "hidden" })
      expect(await expand.locator("..").textContent()).toContain("16 位")
      await prefer.click()
      await confirmation
        .getByRole("button", { name: "优先使用", exact: true })
        .press("Enter")
      await expect
        .poll(() => expand.locator("..").textContent())
        .toContain("24 位")
      await page.reload()
      await expand.waitFor()
      expect(await expand.locator("..").textContent()).toContain("24 位")
    } finally {
      await page.close()
    }
  })

  it("shows the effective setting and the overridden values in matching order", async () => {
    const entry = (host: string, length: number) => ({
      site: host,
      rules: [],
      behavior: {
        generator: { ...SHORT_PASSWORDS_RULE.behavior.generator, length },
      },
    })
    await extension.clearStorage({
      language: "zh-CN",
      sites: [
        entry("example.com", 32),
        entry("*.example.com", 24),
        entry("dev.example.com", 18),
        entry("*.dev.example.com", 16),
        {
          site: "login.dev.example.com",
          behavior: {},
          rules: [SHORT_PASSWORDS_RULE.id],
        },
      ],
      rules: [SHORT_PASSWORDS_RULE],
    })
    const page = await extension.openExtensionPage(
      "options.html#sites?host=login.dev.example.com",
    )
    page.setDefaultTimeout(4500)
    try {
      await page.setViewportSize({ width: 1120, height: 800 })
      const toggle = page.getByRole("button", { name: "生成密码的规则优先级" })
      await page.getByText("14 位 · 无符号", { exact: true }).waitFor()
      const other = page.getByRole("group", { name: "已被覆盖" })
      expect(await other.count()).toBe(0)
      await toggle.click()
      expect(await other.getByRole("button").allTextContents()).toEqual([
        "*.dev.example.com",
        "dev.example.com",
        "*.example.com",
        "example.com",
      ])
      expect(await page.evaluate(documentLayoutFaults)).toEqual([])
      if (process.env.KEYWARD_UI_SHOTS_DIR)
        await page.screenshot({
          path: `${process.env.KEYWARD_UI_SHOTS_DIR}/priority.png`,
          animations: "disabled",
        })
      await page
        .getByRole("button", { name: "*.dev.example.com", exact: true })
        .click()
      await page.getByRole("dialog").getByText(/16 位/).first().waitFor()
      await page.keyboard.press("Escape")
      await toggle.click()
      await other.waitFor({ state: "detached" })
    } finally {
      await page.close()
    }
  })

  it("shows the effective generator, resets just that override, and respects rule priority and pause", async () => {
    const optionsFor = (length: number) => ({
      generator: { ...SHORT_PASSWORDS_RULE.behavior.generator, length },
    })
    await extension.clearStorage({
      sites: [
        {
          site: "github.com",
          rules: ["short", "long"],
          behavior: { ...optionsFor(128), askSave: false },
        },
      ],
      rules: [
        { id: "short", name: "Short", behavior: optionsFor(10) },
        { id: "long", name: "Long", behavior: optionsFor(30) },
      ],
    })
    const page = await extension.openExtensionPage("options.html#sites")
    page.setDefaultTimeout(4000)
    const tab = (name: string) => page.getByRole("tab", { name }).click()
    const siteRow = page.getByRole("button", { name: "Edit github.com" })
    const change = async (action: string, length: number) => {
      await tab("Shared rules")
      await page.getByRole("button", { name: "Actions for Long" }).click()
      await page.getByRole("menuitem", { name: action }).click()
      await tab("Websites")
      await siteRow
        .getByText(new RegExp(`Generates ${length} characters`))
        .waitFor()
    }
    try {
      await siteRow.getByText(/Generates 128 characters/).waitFor()
      await siteRow.click()
      const dialog = page.getByRole("dialog")
      await dialog.getByText("Overrides Short").waitFor()
      const checkSymbols = async () => {
        await dialog
          .getByRole("button", { name: /^Generated passwords:/ })
          .click()
        await dialog
          .getByRole("checkbox", { name: "Symbols", exact: true })
          .click()
        const input = dialog.getByLabel("Symbol set", { exact: true })
        await input.fill("  ")
        const save = dialog.getByRole("button", { name: "Save", exact: true })
        expect(await save.isDisabled()).toBe(true)
        expect(await input.getAttribute("aria-invalid")).toBe("true")
        await input.fill("!@")
        expect(await save.isEnabled()).toBe(true)
      }
      await checkSymbols()
      await dialog.getByRole("button", { name: /^Use inherited value/ }).click()
      await dialog
        .getByRole("button", { name: /^Generated passwords: 10 characters/ })
        .waitFor()
      await dialog.getByRole("button", { name: "Save", exact: true }).click()
      await dialog.waitFor({ state: "hidden" })
      await page.reload()
      await siteRow.getByText(/Generates 10 characters/).waitFor()
      expect(await siteRow.textContent()).toContain("Doesn't ask to save")
      await change("Move up", 30)
      await change("Pause", 10)
      await change("Resume", 30)
      await tab("Shared rules")
      await page
        .getByRole("button", { name: "Edit rule Long", exact: true })
        .click()
      await checkSymbols()
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
      await dialog.waitFor({ state: "hidden" })
      await tab("Domain matching")
      await page.getByLabel("Saved URI").fill("https://example.com")
      await page.getByLabel("Page URL").fill("https://login.example.com")
      await page.getByRole("button", { name: "Test", exact: true }).click()
      await page.getByText("Match · Base domain", { exact: true }).waitFor()
      await page.getByLabel("Page URL").fill("https://another.example")
      await page.getByRole("button", { name: "Test", exact: true }).click()
      await page.getByText("No match · Base domain", { exact: true }).waitFor()
    } finally {
      await page.close()
    }
  })

  /** The test site's page at `path` on `host`, which may be any `*.localhost` name or 127.0.0.1. */
  function pageUrl(path: string, host = "localhost"): string {
    const url = new URL(path, site.origin)
    url.hostname = host
    return url.href
  }

  function originOf(host: string): string {
    return new URL(pageUrl("/", host)).origin
  }

  async function openPage(path: string, host?: string): Promise<Page> {
    const page = await extension.context.newPage()
    await page.goto(pageUrl(path, host), { waitUntil: "networkidle" })
    return page
  }

  function aliceLogin(uri = site.origin): Record<string, unknown> {
    return loginCipher(bitwarden, { id: "alice", ...ALICE, uri })
  }

  async function passkeyLogin(): Promise<Record<string, unknown>> {
    const { stored } = await createPasskeyCredential({
      rpId: "localhost",
      rpName: "Localhost E2E",
      challenge: toBase64Url(new Uint8Array([1, 2, 3, 4])),
      userId: toBase64Url(new TextEncoder().encode("passkey-user-handle")),
      userName: PASSKEY_USER,
      userDisplayName: "Passkey User",
      pubKeyCredParams: [COSE_ALG_ES256],
      excludeCredentials: [],
      origin: site.origin,
      crossOrigin: false,
    })
    return loginCipher(bitwarden, {
      id: "passkey-login",
      username: PASSKEY_USER,
      password: "Passkey!Fallback#1",
      uri: site.origin,
      passkeys: [bitwarden.encryptPasskey(stored)],
    })
  }

  async function seedVault(
    ciphers: Record<string, unknown>[],
    settings: CaseSettings = {},
  ): Promise<void> {
    bitwarden.reset({ ciphers })
    await extension.seedBitwarden({ server: bitwarden, settings })
  }

  /** Seeds two unlocked accounts, listed first and second, each with one login for the test site. */
  async function seedSiteVaults(
    settingsFor: (vaults: TwoVaults) => CaseSettings,
  ): Promise<void> {
    secondBitwarden.reset({
      ciphers: [
        loginCipher(secondBitwarden, {
          id: "second-login",
          username: SECOND_VAULT_USER,
          password: "Second!Vault#1",
          uri: site.origin,
        }),
      ],
    })
    bitwarden.reset({
      ciphers: [
        loginCipher(bitwarden, {
          id: "first-login",
          username: FIRST_VAULT_USER,
          password: "First!Vault#1",
          uri: site.origin,
        }),
      ],
    })
    await seedTwoVaults(
      extension,
      { server: bitwarden, name: "First Vault" },
      { server: secondBitwarden, name: "Second Vault" },
      settingsFor,
    )
  }

  /** Opens the sign-in form, picks Alice's login in the field's menu and waits for it to be filled. */
  async function fillSignInFromMenu(): Promise<Page> {
    const page = await openPage("/sign-in")
    await page.locator("#sign-in-user").click()
    const row = menuRow(page, ALICE.username)
    await row.waitFor({ state: "visible", timeout: VISIBLE_TIMEOUT_MS })
    await clickOverlay(menuOf(page), row)
    await expect
      .poll(() => page.locator("#sign-in-pass").inputValue(), {
        timeout: 5000,
      })
      .toBe(ALICE.password)
    return page
  }

  it("applies a new 10-character rule to an open suggestion and the next focus without refreshing", async () => {
    await seedVault([])
    const page = await openPage("/signup")
    const field = page.locator("#new-pass")
    await field.click()
    await menuRow(page, "Use a strong password").waitFor({
      timeout: VISIBLE_TIMEOUT_MS,
    })
    const rule = {
      ...SHORT_PASSWORDS_RULE,
      behavior: {
        generator: { ...SHORT_PASSWORDS_RULE.behavior.generator, length: 10 },
      },
    }
    await extension.serviceWorker.evaluate(
      async (updated) => {
        const { storage } = (
          globalThis as unknown as { chrome: typeof browser }
        ).chrome
        const { settings } = (await storage.local.get("settings")) as {
          settings: Partial<Settings>
        }
        await storage.local.set({ settings: { ...settings, ...updated } })
      },
      { rules: [rule], sites: [siteEntry("localhost", {}, [rule.id])] },
    )
    const row = menuRow(page, "Use a 10-character password")
    await row.waitFor({ timeout: 5000 })
    await expect.poll(() => row.textContent()).toMatch(/[A-Za-z0-9]{10}$/)
    const before = await row.textContent()
    await page.keyboard.press("Escape")
    await page.locator(MENU_FRAME).waitFor({ state: "detached", timeout: 5000 })
    await page.locator("#new-pass").blur()
    await field.click()
    await row.waitFor({ timeout: 5000 })
    await expect.poll(() => row.textContent()).toBe(before)
    await clickOverlay(menuOf(page), row)
    await expect.poll(() => field.inputValue()).toBe(before?.slice(-10))
    await page.close()
  })

  /** Fills the suggested password into the sign-up form and returns it. */
  async function suggestedPassword(
    label = "Use a strong password",
  ): Promise<string> {
    const page = await openPage("/signup")
    await page.locator("#new-pass").click()
    const row = menuRow(page, label)
    await row.waitFor({ state: "visible", timeout: VISIBLE_TIMEOUT_MS })
    await clickOverlay(menuOf(page), row)
    const field = page.locator("#new-pass")
    await expect.poll(() => field.inputValue(), { timeout: 5000 }).not.toBe("")
    const password = await field.inputValue()
    await page.close()
    return password
  }

  /**
   * The usernames the menu of the login page lists, once it shows `expectedFirst`. The menu draws
   * the rows of every vault from one reply, so the others are there with the first.
   */
  async function menuUsernames(expectedFirst: string): Promise<string[]> {
    const page = await openPage("/login")
    await page.locator("#username").click()
    await menuRow(page, expectedFirst).waitFor({
      state: "visible",
      timeout: VISIBLE_TIMEOUT_MS,
    })
    const rows = await menuOf(page).getByRole("menuitem").allInnerTexts()
    await page.close()
    return [FIRST_VAULT_USER, SECOND_VAULT_USER].filter((username) =>
      rows.some((row) => row.includes(username)),
    )
  }

  /** Submits a new login on the login page, saves it from the prompt and waits for one server to get it. */
  async function saveNewLogin(
    expectedServer: MockBitwardenServer,
  ): Promise<void> {
    const page = await openPage("/login")
    await submitNewLogin(page)
    await promptTitle(page, SAVE_TITLE).waitFor({
      state: "visible",
      timeout: VISIBLE_TIMEOUT_MS,
    })
    const prompt = page.frameLocator(SAVE_PROMPT_FRAME)
    await clickOverlay(
      prompt,
      prompt.getByRole("button", { name: "Save", exact: true }),
    )
    await savePromptClosed(page)
    await expect
      .poll(() => expectedServer.state.ciphers.length, { timeout: 10_000 })
      .toBe(2)
    await page.close()
  }

  async function expectSavePrompt(shown: boolean): Promise<void> {
    const page = await openPage("/login")
    await submitNewLogin(page)
    await expectPrompt(page, SAVE_TITLE, shown)
    await page.close()
  }

  async function expectUpdatePrompt(shown: boolean): Promise<void> {
    const page = await openPage("/change-password")
    await changeAlicePassword(page)
    await expectPrompt(page, UPDATE_TITLE, shown)
    await page.close()
  }

  async function expectPrompt(
    page: Page,
    title: string,
    shown: boolean,
  ): Promise<void> {
    if (shown) {
      await promptTitle(page, title).waitFor({
        state: "visible",
        timeout: VISIBLE_TIMEOUT_MS,
      })
      return
    }
    await page.waitForTimeout(ABSENCE_WAIT_MS)
    expect(await page.locator(SAVE_PROMPT_FRAME).count()).toBe(0)
  }

  async function boxOf(element: Locator) {
    const box = await element.boundingBox()
    if (!box) throw new Error("The element is not on the page")
    return {
      left: box.x,
      right: box.x + box.width,
      middle: box.y + box.height / 2,
    }
  }

  it("distinguishes long vault names and keeps the default save destination separate from the source filter", async () => {
    const account =
      "designer@studio.example · vault.department.long-hostname.example"
    const first = `${account}.one`
    const second = `${account}.two`
    await seedTwoVaults(
      extension,
      { server: bitwarden, name: first },
      { server: secondBitwarden, name: second },
    )
    const page = await extension.openExtensionPage(
      "options.html#vaults?section=save",
    )
    page.setDefaultTimeout(5000)
    try {
      await page.setViewportSize({ width: 400, height: 720 })
      const target = page.getByRole("combobox", { name: "Save new logins to" })
      await target.click()
      const option = page.getByRole("option", { name: second })
      await option.waitFor()
      expect(await page.evaluate(documentLayoutFaults)).toEqual([])
      if (process.env.KEYWARD_UI_SHOTS_DIR)
        await page.screenshot({
          path: `${process.env.KEYWARD_UI_SHOTS_DIR}/long-vaults.png`,
          animations: "disabled",
        })
      await option.click()
      const sources = page.getByRole("button", { name: /^Show items from:/ })
      await sources.click()
      await page.getByRole("menuitemcheckbox", { name: first }).click()
      await page.keyboard.press("Escape")
      await expect.poll(() => sources.textContent()).toContain(first)
      await page.reload()
      await expect.poll(() => sources.textContent()).toContain(first)
      expect(await target.textContent()).toContain(second)
      await sources.click()
      await page
        .getByRole("menuitemcheckbox", { name: "All", exact: true })
        .click()
      await expect.poll(() => sources.textContent()).toBe("All")
      expect(await target.textContent()).toContain(second)
    } finally {
      await page.close()
    }
  })

  it("opens the vault list on its field, with a long name clear of the check mark", async () => {
    const account = "designer@studio.example · vault.long-hostname.example"
    await seedTwoVaults(
      extension,
      { server: bitwarden, name: `${account}.one` },
      { server: secondBitwarden, name: `${account}.two` },
    )
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(5000)
    try {
      await popup.setViewportSize({ width: 380, height: 600 })
      await popup.getByRole("button", { name: "Add item" }).click()
      const field = popup.getByRole("combobox", { name: "Save to" })
      await field.click()
      const chosen = popup.getByRole("option", { selected: true })
      await chosen.waitFor()
      await popup.evaluate(() =>
        Promise.all(document.getAnimations().map(({ finished }) => finished)),
      )

      const fieldBox = await boxOf(field)
      const listBox = await boxOf(popup.locator('[data-slot="select-content"]'))
      const ringWidth = 1
      expect(listBox.left - ringWidth).toBeCloseTo(fieldBox.left, 0)
      expect(listBox.right + ringWidth).toBeCloseTo(fieldBox.right, 0)

      const rowBox = await boxOf(chosen)
      const iconBox = await boxOf(chosen.locator("img"))
      const nameBox = await boxOf(chosen.getByText(account))
      const checkBox = await boxOf(chosen.locator("svg"))
      expect(iconBox.middle).toBeCloseTo(rowBox.middle, 0)
      expect(nameBox.right).toBeLessThanOrEqual(checkBox.left)
    } finally {
      await popup.close()
    }
  })

  it("uses the fallback vault filter and honors explicit exceptions when Keyward is off by default", async () => {
    await seedSiteVaults((vaults) => ({ defaultVaults: [vaults.second] }))
    expect(await menuUsernames(SECOND_VAULT_USER)).toEqual([SECOND_VAULT_USER])
    await seedSiteVaults((vaults) => ({
      defaultEnabled: false,
      defaultVaults: [vaults.second],
      sites: [
        siteEntry("localhost", { enabled: true, vaults: [vaults.first] }),
      ],
    }))
    expect(await menuUsernames(FIRST_VAULT_USER)).toEqual([FIRST_VAULT_USER])
    await seedVault([aliceLogin()], { defaultEnabled: false })
    const page = await openPage("/login")
    try {
      await page.locator("#username").click()
      await page.waitForTimeout(ABSENCE_WAIT_MS)
      expect(await keywardOverlaysIn(page)).toEqual({ fieldIcons: 0, menus: 0 })
    } finally {
      await page.close()
    }
  })

  it("updates an open page when a built-in field exception is toggled", async () => {
    await seedVault([], { menuTrigger: "click", language: "en" })
    const page = await extension.context.newPage()
    const settings = await extension.openExtensionPage("options.html#sites")
    try {
      await page.route("**/*", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: '<form><input style="height:40px" id="q" autocomplete="username" aria-label="Filter"><input type="password" style="height:40px"></form>',
        }),
      )
      await page.goto("https://github.com/keyward-test")
      const field = page.locator("#q")
      await page.bringToFront()
      await page.locator("input[type=password]").focus()
      await fieldIconPoint(page, page.locator("input[type=password]"))
      await field.focus()
      const box = await field.boundingBox()
      if (!box) throw new Error("Missing field")
      const atIcon = () =>
        page.evaluate(
          ({ x, y, width, height }) =>
            document.elementFromPoint(x + width - 18, y + height / 2)
              ?.localName,
          box,
        )
      expect(await atIcon()).toBe("input")
      await settings
        .getByRole("textbox", { name: "Web address" })
        .fill("github.com")
      const control = settings.getByRole("switch", {
        name: "Built-in field detection fixes",
      })
      await control.click()
      await page.bringToFront()
      await field.focus()
      await fieldIconPoint(page, field)
      await control.click()
      await page.bringToFront()
      await expect.poll(atIcon).toBe("input")
    } finally {
      await page.close()
      await settings.close()
    }
  })

  const scenarios: Record<SiteBehaviorKey, SiteRuleScenario> = {
    enabled: {
      difference:
        "off, the site gets no field icon, no menu and no offer to save",
      control: async () => {
        await seedVault([aliceLogin()])
        const page = await openPage("/login")
        await page.locator("#username").click()
        await menuRow(page, ALICE.username).waitFor({
          state: "visible",
          timeout: VISIBLE_TIMEOUT_MS,
        })
        expect(await page.locator(FIELD_ICONS).count()).toBe(1)
        await submitNewLogin(page)
        await expectPrompt(page, SAVE_TITLE, true)
        await page.close()
      },
      rule: async () => {
        await seedVault([aliceLogin()], {
          sites: [siteEntry("localhost", { enabled: false })],
        })
        const page = await openPage("/login")
        await page.locator("#username").click()
        await submitNewLogin(page)
        await expectPrompt(page, SAVE_TITLE, false)
        expect(await keywardOverlaysIn(page)).toEqual({
          fieldIcons: 0,
          menus: 0,
        })
        await page.close()
      },
    },

    menuTrigger: {
      difference:
        "on click, the menu opens from the field icon only; off, the field gets neither",
      control: async () => {
        await seedVault([aliceLogin()])
        const page = await openPage("/login")
        await page.locator("#username").click()
        await menuRow(page, ALICE.username).waitFor({
          state: "visible",
          timeout: VISIBLE_TIMEOUT_MS,
        })
        await page.close()
      },
      rule: async () => {
        await seedVault([aliceLogin()], {
          sites: [
            siteEntry("localhost", { menuTrigger: "click" }),
            siteEntry("off.localhost", { menuTrigger: "off" }),
          ],
        })
        const page = await openPage("/login")
        const username = page.locator("#username")
        await username.click()
        const icon = await fieldIconPoint(page, username)
        await page.waitForTimeout(ABSENCE_WAIT_MS)
        expect(await page.locator(MENU_FRAME).count()).toBe(0)
        await page.mouse.click(icon.x, icon.y)
        await menuRow(page, ALICE.username).waitFor({
          state: "visible",
          timeout: VISIBLE_TIMEOUT_MS,
        })
        await page.close()

        const offPage = await openPage("/login", "off.localhost")
        await offPage.locator("#username").click()
        await offPage.waitForTimeout(ABSENCE_WAIT_MS)
        expect(await keywardOverlaysIn(offPage)).toEqual({
          fieldIcons: 0,
          menus: 0,
        })
        await offPage.close()
      },
    },

    autoSubmit: {
      difference: "on, filling a login submits its form",
      // Keyward submits in the same task as it fills, so a submission shows by the time the
      // password is in.
      control: async () => {
        await seedVault([aliceLogin()])
        const page = await fillSignInFromMenu()
        expect(await page.locator("#sign-in-status").textContent()).toBe("")
        await page.close()
      },
      rule: async () => {
        await seedVault([aliceLogin()], {
          sites: [siteEntry("localhost", { autoSubmit: true })],
        })
        const page = await fillSignInFromMenu()
        expect(await page.locator("#sign-in-status").textContent()).toBe(
          "Submitted",
        )
        await page.close()
      },
    },

    crossSiteFrames: {
      difference:
        "off, a sign-in form framed from another site gets no field icon and no menu",
      control: async () => {
        await seedVault([aliceLogin(originOf("127.0.0.1"))])
        const page = await openPage("/framed-sign-in")
        const frame = page.frameLocator("#sign-in-frame")
        await frame.locator("#sign-in-user").click()
        await menuRow(frame, ALICE.username).waitFor({
          state: "visible",
          timeout: VISIBLE_TIMEOUT_MS,
        })
        expect(await frame.locator(FIELD_ICONS).count()).toBe(1)
        await page.close()
      },
      rule: async () => {
        await seedVault([aliceLogin(originOf("127.0.0.1"))], {
          sites: [siteEntry("localhost", { crossSiteFrames: false })],
        })
        const page = await openPage("/framed-sign-in")
        const frame = page.frameLocator("#sign-in-frame")
        await frame.locator("#sign-in-user").click()
        await page.waitForTimeout(ABSENCE_WAIT_MS)
        expect(await keywardOverlaysIn(frame)).toEqual({
          fieldIcons: 0,
          menus: 0,
        })
        await page.close()
      },
    },

    httpAuth: {
      difference:
        "off, the site's sign-in dialog is left to the browser instead of Keyward's popup",
      // Once signed in, the browser sends the login to the site unasked, and no dialog follows.
      ruleCaseFirst: true,
      control: async () => {
        await seedVault([aliceLogin()])
        const page = await extension.context.newPage()
        const navigation = page.goto(pageUrl("/basic-auth"), {
          waitUntil: "domcontentloaded",
        })
        const popup = await extension.openRequestedPopup("httpAuth")
        await popup.getByText("Sign in to localhost").waitFor({
          state: "visible",
          timeout: VISIBLE_TIMEOUT_MS,
        })
        await clickToClose(popup.getByRole("button", { name: ALICE.username }))
        await navigation
        await expect
          .poll(() => page.locator("#auth-ok").textContent(), {
            timeout: 5000,
          })
          .toBe(`${ALICE.username}:${ALICE.password}`)
        await page.close()
      },
      rule: async () => {
        await seedVault([aliceLogin()], {
          sites: [siteEntry("localhost", { httpAuth: false })],
        })
        const page = await extension.context.newPage()
        // Headless Chrome has no sign-in dialog of its own to show, so the browser fails the
        // navigation once Keyward leaves the challenge to it.
        const navigationError = await page
          .goto(pageUrl("/basic-auth"), { waitUntil: "domcontentloaded" })
          .then(
            () => "",
            (error: unknown) => String(error),
          )
        expect(navigationError).toContain("ERR_INVALID_AUTH_CREDENTIALS")
        const popup = await extension.openExtensionPage("popup.html")
        await popup.getByPlaceholder("Search").waitFor({
          state: "visible",
          timeout: VISIBLE_TIMEOUT_MS,
        })
        expect(await popup.getByText("Sign in to localhost").count()).toBe(0)
        await popup.close()
        await page.close()
      },
    },

    takeOverPasskeys: {
      difference:
        "off, the menu offers no passkey and leaves passkey sign-in to the browser",
      control: async () => {
        await seedVault([await passkeyLogin()])
        const page = await openPage("/passkey")
        await page.locator("#pk-user").click()
        await menuRow(page, "Passkey ·").waitFor({
          state: "visible",
          timeout: VISIBLE_TIMEOUT_MS,
        })
        await page.close()
      },
      rule: async () => {
        await seedVault([await passkeyLogin()], {
          sites: [siteEntry("localhost", { takeOverPasskeys: false })],
        })
        const page = await openPage("/passkey")
        await page.locator("#pk-user").click()
        await menuRow(page, PASSKEY_USER).waitFor({
          state: "visible",
          timeout: VISIBLE_TIMEOUT_MS,
        })
        expect(await menuRow(page, "Passkey ·").count()).toBe(0)
        await page.close()
      },
    },

    askSave: {
      difference:
        "off, a new login gets no offer to save, while a changed password still gets the offer to update",
      control: async () => {
        await seedVault([aliceLogin()])
        await expectSavePrompt(true)
      },
      rule: async () => {
        await seedVault([aliceLogin()], {
          sites: [siteEntry("localhost", { askSave: false })],
        })
        await expectSavePrompt(false)
        await expectUpdatePrompt(true)
      },
    },

    askUpdate: {
      difference:
        "off on the site itself, over its rule's on, a changed password gets no offer to update, while a new login still gets the offer to save",
      control: async () => {
        await seedVault([aliceLogin()], {
          askUpdate: false,
          rules: [ASK_TO_UPDATE_RULE],
          sites: [siteEntry("localhost", {}, [ASK_TO_UPDATE_RULE.id])],
        })
        await expectUpdatePrompt(true)
      },
      rule: async () => {
        await seedVault([aliceLogin()], {
          askUpdate: false,
          rules: [ASK_TO_UPDATE_RULE],
          sites: [
            siteEntry("localhost", { askUpdate: false }, [
              ASK_TO_UPDATE_RULE.id,
            ]),
          ],
        })
        await expectUpdatePrompt(false)
        await expectSavePrompt(true)
      },
    },

    saveTargets: {
      difference:
        "set to the second vault, a new login is saved there instead of the first vault",
      control: async () => {
        await seedSiteVaults(() => ({}))
        await saveNewLogin(bitwarden)
        expect(secondBitwarden.state.ciphers).toHaveLength(1)
      },
      rule: async () => {
        await seedSiteVaults((vaults) => ({
          sites: [siteEntry("localhost", { saveTargets: [vaults.second] })],
        }))
        await saveNewLogin(secondBitwarden)
        expect(bitwarden.state.ciphers).toHaveLength(1)
      },
    },

    generator: {
      difference:
        "taken on from a named rule, the suggested password follows the rule's options",
      control: async () => {
        await seedVault([])
        const password = await suggestedPassword()
        expect(password).toHaveLength(20)
      },
      rule: async () => {
        await seedVault([], {
          rules: [SHORT_PASSWORDS_RULE],
          sites: [siteEntry("localhost", {}, [SHORT_PASSWORDS_RULE.id])],
        })
        const password = await suggestedPassword("Use a 14-character password")
        expect(password).toMatch(/^[A-Za-z0-9]{14}$/)
      },
    },

    vaults: {
      difference: "set to one vault, the menu lists only that vault's logins",
      control: async () => {
        await seedSiteVaults(() => ({
          sites: [siteEntry("localhost", { vaults: ["bitwarden"] })],
        }))
        expect(await menuUsernames(FIRST_VAULT_USER)).toEqual([
          FIRST_VAULT_USER,
          SECOND_VAULT_USER,
        ])
      },
      rule: async () => {
        await seedSiteVaults((vaults) => ({
          sites: [siteEntry("localhost", { vaults: [vaults.first] })],
        }))
        expect(await menuUsernames(FIRST_VAULT_USER)).toEqual([
          FIRST_VAULT_USER,
        ])
      },
    },

    match: {
      difference:
        "host match on the parent site, a login saved for a sibling subdomain is not offered",
      control: async () => {
        await seedVault([aliceLogin(originOf("app.example.localhost"))])
        const page = await openPage("/login", "login.example.localhost")
        await page.locator("#username").click()
        await menuRow(page, ALICE.username).waitFor({
          state: "visible",
          timeout: VISIBLE_TIMEOUT_MS,
        })
        await page.close()
      },
      rule: async () => {
        await seedVault([aliceLogin(originOf("app.example.localhost"))], {
          sites: [siteEntry("example.localhost", { match: MatchType.Host })],
        })
        const page = await openPage("/login", "login.example.localhost")
        const field = page.locator("#username")
        await field.click()
        const icon = await fieldIconPoint(page, field)
        await page.locator(MENU_FRAME).waitFor({ state: "attached" })
        await expect
          .poll(() => field.getAttribute("autocomplete"))
          .toBe("username")
        expect(await page.locator(MENU_FRAME).isVisible()).toBe(false)
        await page.mouse.click(icon.x, icon.y)
        await menuOf(page)
          .getByRole("menu")
          .getByText("No logins for login.example.localhost")
          .waitFor({ state: "visible", timeout: VISIBLE_TIMEOUT_MS })
        expect(await menuRow(page, ALICE.username).count()).toBe(0)
        await page.close()
      },
    },
  }

  for (const [key, scenario] of Object.entries(scenarios)) {
    it(`${key}: ${scenario.difference}`, async () => {
      const cases = scenario.ruleCaseFirst
        ? [scenario.rule, scenario.control]
        : [scenario.control, scenario.rule]
      for (const runCase of cases) await runCase()
    })
  }
})
