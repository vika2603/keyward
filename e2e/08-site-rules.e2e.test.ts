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
  type ExtensionHarness,
  launchExtension,
  OVERLAY_SETTLE_WAIT_MS,
  savePromptClosed,
} from "./harness"
import { type MockBitwardenServer, startMockBitwarden } from "./mock-bitwarden"
import { startTestSite, type TestSiteServer } from "./test-site"

/**
 * How long a case waits before taking it that Keyward shows nothing. The control cases show the
 * same icon, menu or prompt well within it.
 */
const ABSENCE_WAIT_MS = 1500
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

const SHORT_PASSWORDS_RULE: SiteRule = {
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
}

/** The stored settings a case writes over the harness's defaults. */
type CaseSettings = Partial<Settings>

/** Vault IDs of the two seeded Bitwarden accounts, as site settings name them. */
interface TwoVaults {
  first: string
  second: string
}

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

interface ExtensionStorageArea {
  get(keys: string | string[] | null): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
}

interface ExtensionStorageGlobal {
  chrome: {
    storage: { local: ExtensionStorageArea; session: ExtensionStorageArea }
  }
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
  return page.frameLocator(SAVE_PROMPT_FRAME).getByText(title)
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

  /**
   * Seeds two unlocked accounts, one on each mock server, listed first and second, each with
   * one login for the test site. The harness seeds one account and clears storage first, so the
   * second account's storage is read back after seeding it and added beside the first one's.
   */
  async function seedTwoVaults(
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
    const secondAccountId = await extension.seedBitwarden({
      server: secondBitwarden,
      name: "Second Vault",
    })
    const secondAccountStorage = await extension.serviceWorker.evaluate(
      async () => {
        const { storage } = (globalThis as unknown as ExtensionStorageGlobal)
          .chrome
        const [local, session] = await Promise.all([
          storage.local.get(null),
          storage.session.get(null),
        ])
        return {
          local: Object.fromEntries(
            Object.entries(local).filter(([key]) =>
              key.startsWith("bitwarden."),
            ),
          ),
          session: Object.fromEntries(
            Object.entries(session).filter(([key]) =>
              key.startsWith("bitwarden."),
            ),
          ),
        }
      },
    )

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
    const firstAccountId = await extension.seedBitwarden({
      server: bitwarden,
      name: "First Vault",
    })
    const vaults: TwoVaults = {
      first: `bitwarden:${firstAccountId}`,
      second: `bitwarden:${secondAccountId}`,
    }
    await extension.serviceWorker.evaluate(
      async ({ added, caseSettings }) => {
        const { storage } = (globalThis as unknown as ExtensionStorageGlobal)
          .chrome
        const stored = await storage.local.get([
          "bitwarden.accounts",
          "settings",
        ])
        const accounts = [
          stored["bitwarden.accounts"],
          added.local["bitwarden.accounts"],
        ].flatMap((list) => (Array.isArray(list) ? list : []))
        await storage.session.set(added.session)
        await storage.local.set({
          ...added.local,
          "bitwarden.accounts": accounts,
          settings: Object.assign({}, stored.settings, caseSettings),
          "sources.changedAt": Date.now(),
        })
      },
      { added: secondAccountStorage, caseSettings: settingsFor(vaults) },
    )
  }

  /** Opens the sign-in form, picks Alice's login in the field's menu and waits for it to be filled. */
  async function fillSignInFromMenu(): Promise<Page> {
    const page = await openPage("/sign-in")
    await page.locator("#sign-in-user").click()
    const row = menuRow(page, ALICE.username)
    await row.waitFor({ state: "visible", timeout: VISIBLE_TIMEOUT_MS })
    await page.waitForTimeout(OVERLAY_SETTLE_WAIT_MS)
    await row.click()
    await expect
      .poll(() => page.locator("#sign-in-pass").inputValue(), {
        timeout: 5000,
      })
      .toBe(ALICE.password)
    return page
  }

  /** Fills the suggested password into the sign-up form and returns it. */
  async function suggestedPassword(): Promise<string> {
    const page = await openPage("/signup")
    await page.locator("#new-pass").click()
    const row = menuRow(page, "Use a strong password")
    await row.waitFor({ state: "visible", timeout: VISIBLE_TIMEOUT_MS })
    await page.waitForTimeout(OVERLAY_SETTLE_WAIT_MS)
    await row.click()
    const field = page.locator("#new-pass")
    await expect.poll(() => field.inputValue(), { timeout: 5000 }).not.toBe("")
    const password = await field.inputValue()
    await page.close()
    return password
  }

  /** The usernames the menu of the login page lists, once it shows `expectedFirst`. */
  async function menuUsernames(expectedFirst: string): Promise<string[]> {
    const page = await openPage("/login")
    await page.locator("#username").click()
    await menuRow(page, expectedFirst).waitFor({
      state: "visible",
      timeout: VISIBLE_TIMEOUT_MS,
    })
    await page.waitForTimeout(OVERLAY_SETTLE_WAIT_MS)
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
    await page.waitForTimeout(OVERLAY_SETTLE_WAIT_MS)
    await page
      .frameLocator(SAVE_PROMPT_FRAME)
      .getByRole("button", { name: "Save", exact: true })
      .click()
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
        await popup.getByRole("button", { name: ALICE.username }).click()
        await navigation
        await expect
          .poll(() => page.locator("#auth-ok").textContent(), {
            timeout: 5000,
          })
          .toBe(`${ALICE.username}:${ALICE.password}`)
        await popup.close().catch(() => {})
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
        await seedTwoVaults(() => ({}))
        await saveNewLogin(bitwarden)
        expect(secondBitwarden.state.ciphers).toHaveLength(1)
      },
      rule: async () => {
        await seedTwoVaults((vaults) => ({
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
        const password = await suggestedPassword()
        expect(password).toMatch(/^[A-Za-z0-9]{14}$/)
      },
    },

    vaults: {
      difference: "set to one vault, the menu lists only that vault's logins",
      control: async () => {
        await seedTwoVaults(() => ({
          sites: [siteEntry("localhost", { vaults: ["bitwarden"] })],
        }))
        expect(await menuUsernames(FIRST_VAULT_USER)).toEqual([
          FIRST_VAULT_USER,
          SECOND_VAULT_USER,
        ])
      },
      rule: async () => {
        await seedTwoVaults((vaults) => ({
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
        await page.locator("#username").click()
        await menuOf(page)
          .getByText("No passwords for login.example.localhost")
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
