import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Cmd } from "@/lib/providers/apple/protocol"
import {
  clickOverlay,
  type ExtensionHarness,
  launchExtension,
  openPopupWindow,
  promptHeading,
  savePromptClosed,
} from "./harness"
import { startMockBitwarden } from "./mock-bitwarden"
import { MockPasswordsHelper, PAIRING_CODE } from "./mock-passwords-helper"
import { startTestSite, type TestSiteServer } from "./test-site"
import { seedTwoVaults } from "./two-vaults"

interface RuntimeGlobal {
  chrome: { runtime: { sendMessage(message: object): Promise<unknown> } }
}

/** Pairs as the popup does, without its view. */
async function pairPasswords(extension: ExtensionHarness): Promise<void> {
  const page = await extension.openExtensionPage("popup.html?window=1")
  const send = (type: string, payload: object) =>
    page.evaluate(
      (message) =>
        (globalThis as unknown as RuntimeGlobal).chrome.runtime.sendMessage(
          message,
        ),
      { keyward: 1, type, payload },
    )
  await send("apple.startPairing", { restart: false })
  expect(await send("apple.submitCode", { code: PAIRING_CODE })).toMatchObject({
    ok: true,
    value: { phase: "paired" },
  })
  await page.close()
}

describe("Passwords through its helper", () => {
  let extension: ExtensionHarness
  let site: TestSiteServer
  let passwords: MockPasswordsHelper

  beforeEach(async () => {
    extension = await launchExtension()
    site = await startTestSite()
    passwords = await MockPasswordsHelper.install(extension)
    passwords.logins = [
      { username: "me@example.test", site: "localhost", password: "Saved-1" },
      {
        username: "admin",
        site: "localhost",
        password: "Saved-2",
        code: "246810",
      },
    ]
    await extension.clearStorage({ appleEnabled: true })
  })

  afterEach(async () => {
    await extension.close()
    await site.close()
    passwords.close()
  })

  /** Opens a page and its menu under `selector`, once the menu lists `login`. */
  async function openMenu(pathname: string, selector: string, login: string) {
    const page = await extension.context.newPage()
    await page.goto(`${site.origin}${pathname}`, { waitUntil: "networkidle" })
    const field = page.locator(selector)
    await field.click()
    const frame = page.frameLocator('iframe[src*="inline-menu.html"]')
    const row = frame.getByRole("menuitem", { name: login })
    return { page, field, frame, row }
  }

  it("finds an alternate IP in both the page filter and the Passwords search", async () => {
    const address = "192.0.2.40"
    passwords.logins = Array.from({ length: 6 }, (_, index) => ({
      username: `user-${index}`,
      site: `service-${index}.example.test`,
      alsoFor: index === 1 ? ["localhost", address] : ["localhost"],
      password: "fixture-only",
    }))
    await pairPasswords(extension)
    const { frame, row, field } = await openMenu(
      "/login",
      "#username",
      "user-1",
    )
    const filter = frame.getByPlaceholder("Filter logins…")
    await filter.fill(address, { timeout: 5000 })
    await row.waitFor({ timeout: 5000 })
    await expect
      .poll(() => frame.getByRole("menuitem", { name: /user-/ }).count())
      .toBe(1)
    expect(await field.inputValue()).toBe("")
    const popup = await extension.openExtensionPage("popup.html?window=1")
    popup.setDefaultTimeout(5000)
    const search = popup.getByRole("searchbox")
    for (const query of [
      address,
      `${address}:8443`,
      `https://${address}:8443/login`,
    ]) {
      await search.fill(query)
      await popup
        .getByRole("button", { name: /user-1/ })
        .first()
        .waitFor()
      await search.fill("missing.example.test")
      await popup
        .getByRole("button", { name: /user-1/ })
        .first()
        .waitFor({ state: "hidden" })
    }
    expect(passwords.queries).not.toContain(Cmd.GetPasswordForLoginName)
  })

  it("returns to the original password field after pairing without filling it", async () => {
    const { page, field, frame, row } = await openMenu(
      "/login",
      "#password",
      "me@example.test",
    )
    await clickOverlay(
      frame,
      frame.getByRole("menuitem", { name: /Pair Passwords/ }),
    )
    const popup = await extension.openRequestedPopup("connect")
    const code = popup.locator('[data-slot="input-otp"]')
    await code.fill("123", { timeout: 5000 })
    const fourth = popup.locator('[data-slot="input-otp-slot"]').nth(3)
    // A shared divider must still outline the active slot on its left.
    await expect
      .poll(() =>
        fourth.evaluate((slot) => ({
          active: slot.dataset.active,
          border: getComputedStyle(slot).borderWidth,
        })),
      )
      .toEqual({ active: "true", border: "1px" })
    const closed = popup.waitForEvent("close", { timeout: 8000 })
    await code.fill(PAIRING_CODE, { timeout: 5000 })
    await closed
    // The account must actually be selectable, not just present behind the loading rows.
    await row.click({ trial: true, timeout: 5000 })
    await expect
      .poll(() => field.evaluate((node) => node === document.activeElement))
      .toBe(true)
    expect(await field.inputValue()).toBe("")
    expect(await page.locator("#username").inputValue()).toBe("")
    await field.press("Escape")
    await page
      .locator('iframe[src*="inline-menu.html"]')
      .waitFor({ state: "detached", timeout: 5000 })
  })

  it("offers to sign in to Bitwarden with a login saved under another of its websites, and reads it", async () => {
    const username = "me@example.test"
    const server = "vault.example.test"
    passwords.logins = [
      {
        username: "cloud@example.test",
        site: "bitwarden.com",
        password: "Cloud-1",
      },
      {
        username,
        site: "example.org",
        alsoFor: [server],
        password: "Master-1",
      },
      { username, site: server, password: "Outdated-1" },
    ]
    await pairPasswords(extension)
    const page = await extension.openExtensionPage("options.html#onboard")
    page.setDefaultTimeout(5000)
    const fromPasswords = page.getByRole("button", {
      name: "Sign in with Passwords",
    })
    await fromPasswords.waitFor()
    const password = page.getByLabel("Master password", { exact: true })
    const accounts = page.getByRole("option")
    const listed = () => accounts.allTextContents()
    // A field lists the accounts of the server chosen, and of no other.
    await password.click()
    await accounts.first().waitFor()
    expect(await listed()).toEqual(["cloud@example.test"])
    await password.press("Escape")
    await accounts.first().waitFor({ state: "hidden" })
    await page.getByRole("button", { name: "Self-hosted" }).click()
    await page.getByLabel("Server URL").fill(`https://${server}`)
    await page.getByRole("button", { name: "Save" }).click()
    await page.getByRole("button", { name: `Server: ${server}` }).waitFor()
    // No list is open for an address Passwords does not keep, so the rest of the form stays in reach.
    await page.getByLabel("Email").fill("nobody@example.test")
    await page.getByRole("button", { name: "Sign in with a passkey" }).waitFor()
    await password.click()
    await accounts.first().waitFor()
    expect(await listed()).toEqual([
      `example.org · ${username}`,
      `${server} · ${username}`,
    ])
    const answer = vi.spyOn(passwords, "answerQuery")
    // The same email can name two services. Pick the second by keyboard.
    await password.press("ArrowDown")
    await password.press("ArrowDown")
    await password.press("Enter")
    // The password was read, so the sign-in goes on to the server, which does not exist.
    await page.getByText("Can't reach the server.").waitFor()
    expect(answer).toHaveBeenCalledWith(
      Cmd.GetPasswordForLoginName,
      expect.objectContaining({ URL: server, USR: username }),
    )
  })

  it("pairs Passwords from the Bitwarden sign-in when it is not paired yet, and goes on to sign in", async () => {
    const username = "me@example.test"
    const server = "vault.example.test"
    passwords.logins = [{ username, site: server, password: "Master-1" }]
    const page = await extension.openExtensionPage("options.html#onboard")
    page.setDefaultTimeout(5000)
    // Whether Passwords keeps an account shows only once it is paired, so it is offered at once.
    const fromPasswords = page.getByRole("button", {
      name: "Sign in with Passwords",
    })
    await fromPasswords.waitFor()
    await page.getByRole("button", { name: "Self-hosted" }).click()
    await page.getByLabel("Server URL").fill(`https://${server}`)
    await page.getByRole("button", { name: "Save" }).click()
    await page.getByRole("button", { name: `Server: ${server}` }).waitFor()
    await fromPasswords.click()
    const popup = await extension.openRequestedPopup("connect")
    const closed = popup.waitForEvent("close", { timeout: 8000 })
    await popup
      .locator('[data-slot="input-otp"]')
      .fill(PAIRING_CODE, { timeout: 5000 })
    await closed
    // The password was read, so the sign-in goes on to the server, which does not exist.
    await page.getByText("Can't reach the server.").waitFor()
    expect(passwords.queries).toContain(Cmd.GetPasswordForLoginName)
  })

  it("offers one usable Passwords unlock when an unnamed service shares its title", async () => {
    const server = await startMockBitwarden()
    try {
      const host = new URL(server.url).hostname
      const common = { USR: server.email, sites: [host] }
      const answer = vi
        .spyOn(passwords, "answerQuery")
        .mockImplementation(async (cmd) => {
          const read = cmd === Cmd.GetPasswordForLoginName
          if (!read && cmd !== Cmd.GetLoginNamesForUrl) return { STATUS: 3 }
          return {
            STATUS: 0,
            Entries: [
              common,
              {
                ...common,
                customTitle: host,
                ...(read && { PWD: server.masterPassword }),
              },
            ],
          }
        })
      await extension.seedBitwarden({
        server,
        unlocked: false,
        settings: { appleEnabled: true },
      })
      await pairPasswords(extension)
      const popup = await extension.openExtensionPage("popup.html?window=1")
      popup.setDefaultTimeout(5000)
      await popup.getByRole("tab", { name: "Bitwarden" }).click()
      await popup.getByRole("button", { name: /Unlock Bitwarden/ }).click()
      const unlock = popup.getByRole("button", {
        name: /Unlock with Passwords/,
      })
      await unlock.waitFor()
      expect(await unlock.allTextContents()).toEqual(["Unlock with Passwords"])
      const reads = () =>
        answer.mock.calls.filter(([cmd]) => cmd === Cmd.GetPasswordForLoginName)
      expect(reads()).toHaveLength(0)
      await unlock.click()
      await unlock.waitFor({ state: "detached" })
      expect(reads()).toHaveLength(1)
    } finally {
      await server.close()
    }
  })

  it("pairs Passwords from the Bitwarden unlock and goes on to unlock with the master password it keeps", async () => {
    const server = await startMockBitwarden()
    try {
      server.reset({
        ciphers: [
          {
            Id: "kept",
            Type: 1,
            Edit: true,
            Reprompt: 0,
            Name: server.encrypt("Unlocked Vault Site"),
            Login: {
              Username: server.encrypt("someone@example.test"),
              Password: server.encrypt("Kept-1"),
              Uris: [{ Uri: server.encrypt(site.origin), Match: null }],
            },
          },
        ],
      })
      passwords.logins = [
        {
          username: server.email,
          site: new URL(server.url).hostname,
          password: server.masterPassword,
        },
      ]
      await extension.seedBitwarden({
        server,
        unlocked: false,
        settings: { appleEnabled: true },
      })
      const popup = await extension.openExtensionPage("popup.html")
      popup.setDefaultTimeout(5000)
      // Both vaults are closed, and the account is the one chosen to open.
      await popup.getByRole("button", { name: /E2E Vault/ }).click()
      const fromPasswords = popup.getByRole("button", {
        name: "Unlock with Passwords",
      })
      await fromPasswords.click()
      // The pairing takes the unlock's place, which is back as it was after going back.
      const code = popup.locator('[data-slot="input-otp"]')
      await code.waitFor()
      await popup.getByRole("button", { name: "Back" }).click()
      await expect
        .poll(() =>
          fromPasswords.evaluate((button) => button === document.activeElement),
        )
        .toBe(true)
      // The unlock goes on by itself once the code is in.
      await fromPasswords.click()
      await code.fill(PAIRING_CODE)
      await popup.getByRole("tab", { name: "Bitwarden" }).click()
      await popup
        .getByText("Unlocked Vault Site")
        .waitFor({ state: "visible", timeout: 10_000 })
      expect(passwords.queries).toContain(Cmd.GetPasswordForLoginName)
      await popup.close()
    } finally {
      await server.close()
    }
  })

  it("keeps Passwords in front of Bitwarden once Bitwarden opens with a login pinned on the site", async () => {
    const server = await startMockBitwarden({ email: "me@example.test" })
    try {
      server.reset({
        ciphers: [
          {
            Id: "pinned",
            Type: 1,
            Edit: true,
            Reprompt: 0,
            Name: server.encrypt("Pinned"),
            Login: {
              Username: server.encrypt("pinned@example.test"),
              Password: server.encrypt("Pinned-1"),
              Uris: [{ Uri: server.encrypt(site.origin), Match: null }],
            },
          },
        ],
      })
      const accountId = await extension.seedBitwarden({
        server,
        settings: { appleEnabled: true },
      })
      await pairPasswords(extension)
      // The popup opens behind the site, which stays the active tab as it is for the toolbar popup.
      const popup = await extension.context.newPage()
      const page = await extension.context.newPage()
      await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
      await popup.goto(extension.extensionUrl("popup.html"))
      const tabs = popup.getByRole("tab")
      const inOrder = ["This site", "Passwords", "Bitwarden"]
      const account = popup.getByRole("button", { name: /pinned@example/ })
      await account.first().waitFor()
      expect(await tabs.allTextContents()).toEqual(inOrder)

      const pinned = await popup.evaluate(
        (payload) =>
          (globalThis as unknown as RuntimeGlobal).chrome.runtime.sendMessage({
            keyward: 1,
            type: "popup.pin",
            payload,
          }),
        {
          host: "localhost",
          vaultId: `bitwarden:${accountId}`,
          loginId: "pinned",
          pinned: true,
        },
      )
      expect(pinned).toMatchObject({ ok: true })
      await popup.getByLabel("Pinned on this site").first().waitFor()
      expect(await tabs.allTextContents()).toEqual(inOrder)

      // The menu keeps the order too, and the keyboard still goes to the pinned login.
      const field = page.locator("#username")
      await field.click()
      const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
      const rows = menu.getByRole("menuitem")
      await rows.filter({ hasText: "pinned@example" }).waitFor()
      expect(await rows.first().textContent()).toContain("me@example.test")
      await field.press("ArrowDown")
      await expect
        .poll(() => menu.locator('[role="menuitem"]:focus').textContent())
        .toContain("pinned@example.test")
    } finally {
      await server.close()
    }
  })

  it.each(["A", "B"])(
    "lists both services with %s first and fills the chosen one",
    async (first) => {
      const titles = first === "A" ? ["A", "B"] : ["B", "A"]
      vi.spyOn(passwords, "answerQuery").mockImplementation(async (cmd) => {
        const read = cmd === Cmd.GetPasswordForLoginName
        if (!read && cmd !== Cmd.GetLoginNamesForUrl) return { STATUS: 3 }
        return {
          STATUS: 0,
          Entries: (read ? titles.toReversed() : titles).map((title) => ({
            USR: "demo",
            sites: ["localhost"],
            customTitle: `Service ${title}`,
            ...(read && { PWD: `fixture-${title}` }),
          })),
        }
      })
      await pairPasswords(extension)
      const { page, frame } = await openMenu("/login", "#username", "demo")
      const rows = frame.getByRole("menuitem").filter({ hasText: "demo" })
      await rows.first().waitFor({ timeout: 5000 })
      expect(await rows.allTextContents()).toEqual(
        titles.map((title) => expect.stringContaining(`Service ${title}`)),
      )
      await clickOverlay(frame, rows.filter({ hasText: "Service B" }))
      await expect
        .poll(() => page.locator("#password").inputValue())
        .toBe("fixture-B")
    },
  )

  it("attaches deferred codes only to unambiguous Apple logins", async () => {
    const entries = ["Mail", "Files"].map((customTitle) => ({
      USR: "shared",
      sites: ["localhost"],
      customTitle,
    }))
    vi.spyOn(passwords, "answerQuery").mockImplementation(async (cmd) => {
      if (cmd === Cmd.GetLoginNamesForUrl)
        return {
          STATUS: 0,
          Entries: [...entries, { USR: "solo", sites: ["localhost"] }],
        }
      if (cmd === Cmd.GetOneTimeCodes)
        return {
          STATUS: 0,
          Entries: ["shared", "solo"].map((username) => ({
            username,
            domain: "localhost",
            source: "totp",
          })),
        }
      return { STATUS: 3 }
    })
    await pairPasswords(extension)
    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    const popup = await openPopupWindow(extension, "popup.html", 380, 600)
    const rows = popup.locator("[data-row]")
    await expect.poll(() => rows.count()).toBe(3)
    const buttons = popup.getByRole("button", {
      name: /Copy verification code for/,
    })
    await expect.poll(() => buttons.count()).toBe(1)
    expect(await buttons.getAttribute("aria-label")).toBe(
      "Copy verification code for localhost",
    )
  })

  it("fills the user name before the Mac confirms the password, and asks for nothing else", async () => {
    await pairPasswords(extension)
    const confirm = passwords.holdReads()
    const { page, field, frame, row } = await openMenu(
      "/login",
      "#username",
      "me@example.test",
    )
    await row.waitFor()
    passwords.queries.length = 0
    await clickOverlay(frame, row)
    await expect.poll(() => field.inputValue()).toBe("me@example.test")
    await expect
      .poll(() => passwords.queries)
      .toEqual([Cmd.GetPasswordForLoginName])
    expect(await page.locator("#password").inputValue()).toBe("")
    confirm()
    await expect
      .poll(() => page.locator("#password").inputValue())
      .toBe("Saved-1")
  })

  it("shows current site logins before a slow code listing and searches their metadata locally", async () => {
    await pairPasswords(extension)
    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    const release = Promise.withResolvers<void>()
    const waiting = Promise.withResolvers<void>()
    const answer = passwords.answerQuery.bind(passwords)
    vi.spyOn(passwords, "answerQuery").mockImplementation(
      async (cmd, request) => {
        if (cmd === Cmd.GetOneTimeCodes) {
          waiting.resolve()
          await release.promise
        }
        return answer(cmd, request)
      },
    )
    const popup = await openPopupWindow(extension, "popup.html", 380, 600)
    popup.setDefaultTimeout(5000)
    const rows = popup.locator("[data-row]")
    const search = popup.getByRole("searchbox")
    const copyCode = popup.getByRole("button", {
      name: /Copy verification code for/,
    })
    try {
      await waiting.promise
      await expect.poll(() => rows.count()).toBe(2)
      expect(await copyCode.count()).toBe(0)
      await search.fill("ADMIN")
      await expect.poll(() => rows.count()).toBe(1)
      expect(await rows.textContent()).toContain("admin")
      await search.fill("me@example.test")
      await expect
        .poll(() => rows.first().textContent())
        .toContain("me@example.test")
      expect(await rows.count()).toBe(1)
      await search.fill("")
    } finally {
      release.resolve()
    }
    await copyCode.first().waitFor({ state: "attached" })
    expect(passwords.queries).not.toContain(Cmd.GetPasswordForLoginName)
    expect(passwords.queries).not.toContain(Cmd.DidFillOneTimeCode)
  })

  it("updates an open popup and code field on helper pushes without reading a code", async () => {
    await pairPasswords(extension)
    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/otp`, { waitUntil: "networkidle" })
    const icons = page.locator("keyward-field-icons")
    const popup = await openPopupWindow(extension, "popup.html", 380, 600)
    const buttons = popup.getByRole("button", {
      name: /Copy verification code for/,
    })
    await expect.poll(() => buttons.count()).toBe(1)
    await expect.poll(() => icons.count()).toBe(1)
    const before = passwords.logins
    passwords.queries.length = 0
    passwords.logins = before.map(({ username, site: host, password }) => ({
      username,
      site: host,
      password,
    }))
    passwords.notify({ cmd: Cmd.OneTimeCodeAvailable })
    await expect.poll(() => buttons.count()).toBe(0)
    await expect.poll(() => icons.count()).toBe(0)
    passwords.logins = before
    passwords.notify({ cmd: Cmd.OneTimeCodeAvailable })
    await expect.poll(() => buttons.count()).toBe(1)
    await expect.poll(() => icons.count()).toBe(1)
    expect(await page.locator("#otp-code").inputValue()).toBe("")
    expect(passwords.queries).toContain(Cmd.GetOneTimeCodes)
    expect(passwords.queries).not.toContain(Cmd.DidFillOneTimeCode)
  })

  it("reads the code of the chosen login at once", async () => {
    await pairPasswords(extension)
    const { field, frame, row } = await openMenu("/otp", "#otp-code", "admin")
    await row.waitFor()
    passwords.queries.length = 0
    await clickOverlay(frame, row)
    await expect.poll(() => field.inputValue()).toBe("246810")
    expect(passwords.queries).toEqual([Cmd.DidFillOneTimeCode])
  })

  it("stores the login of a sign-in", async () => {
    await pairPasswords(extension)
    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await page.locator("#username").fill("new@example.test")
    await page.locator("#password").fill("New-Pass!2026")
    await page.locator("#submit-ok").click()
    const prompt = page.frameLocator('iframe[src*="save-prompt.html"]')
    await promptHeading(prompt, "Save this login?").waitFor({ timeout: 5000 })
    await clickOverlay(
      prompt,
      prompt.getByRole("button", { name: "Save", exact: true }),
    )
    await savePromptClosed(page)
    expect(passwords.logins.at(-1)).toEqual({
      site: "localhost",
      username: "new@example.test",
      password: "New-Pass!2026",
    })
  })

  it("keeps the list of locked vaults in one place while it opens and closes", async () => {
    const first = await startMockBitwarden()
    const second = await startMockBitwarden({
      email: "second-account-with-a-long-name@keyward.test",
      userId: "user-e2e-second",
    })
    try {
      await seedTwoVaults(
        extension,
        { server: first, name: "First Vault", unlocked: false },
        {
          server: second,
          name: "A second vault whose name is wider than the list",
          unlocked: false,
        },
        () => ({ appleEnabled: true }),
      )
      const page = await extension.context.newPage()
      await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
      await page.locator("#username").fill("new@example.test")
      await page.locator("#password").fill("New-Pass!2026")
      await page.locator("#submit-ok").click()
      const prompt = page.frameLocator('iframe[src*="save-prompt.html"]')
      const select = prompt.getByRole("combobox", { name: "Save to" })
      await select.filter({ hasText: "Passwords" }).waitFor({ timeout: 5000 })

      const places = await prompt.locator("body").evaluateHandle((body) => {
        const seen: string[] = []
        const record = () => {
          const list = body.querySelector('[data-slot="select-content"]')
          const positioner = list?.parentElement
          if (list instanceof HTMLElement && positioner && !positioner.hidden) {
            const top = Math.round(positioner.getBoundingClientRect().top)
            const isCut = top + list.offsetHeight > innerHeight
            const place = `${list.dataset.side} at ${top}, ${list.offsetHeight} high${isCut ? ", cut off" : ""}`
            if (seen.at(-1) !== place) seen.push(place)
          }
          requestAnimationFrame(record)
        }
        record()
        return seen
      })
      const option = prompt.getByRole("option", { name: "First Vault" })
      for (let round = 0; round < 3; round++) {
        await select.click()
        await option.waitFor()
        await select.click()
        await option.waitFor({ state: "hidden" })
      }
      expect(await places.jsonValue()).toEqual([
        expect.stringMatching(/^bottom at \d+, \d+ high$/),
      ])
      // The page gets the space under the prompt back.
      await expect
        .poll(() =>
          prompt
            .locator("form")
            .evaluate(
              (card) => innerHeight - card.getBoundingClientRect().height,
            ),
        )
        .toBe(16)

      // Too short a window for the whole list below the select. Headless Chrome loses clicks on a
      // frame in the lowest 85 px or so of a small window, which the select stays clear of.
      const windowHeight = 365
      await page.setViewportSize({ width: 1280, height: windowHeight })
      await select.click()
      await option.waitFor()
      await prompt
        .getByRole("listbox")
        .evaluate(() =>
          Promise.all(document.getAnimations().map(({ finished }) => finished)),
        )
      const lastOption = await prompt.getByRole("option").last().boundingBox()
      expect(
        lastOption && lastOption.y + lastOption.height,
      ).toBeLessThanOrEqual(windowHeight)
      await select.click()
      await option.waitFor({ state: "hidden" })
      await page.setViewportSize({ width: 1280, height: 720 })

      await select.click()
      await option.click()
      await prompt.getByLabel("Master password").waitFor()
    } finally {
      await first.close()
      await second.close()
    }
  })
})

it("signs in to Bitwarden with an account Passwords keeps for the server, and offers none on another", async () => {
  const extension = await launchExtension()
  try {
    await extension.clearStorage({ appleEnabled: true })
    await extension.context.addInitScript(() => {
      if (location.pathname !== "/options.html") return
      const { runtime } = (
        globalThis as unknown as {
          chrome: {
            runtime: {
              sendMessage: (message: {
                type: string
                payload: Record<string, string>
              }) => Promise<unknown>
            }
          }
        }
      ).chrome
      const send = runtime.sendMessage.bind(runtime)
      runtime.sendMessage = async (message) => {
        const { type, payload } = message
        if (type === "bitwarden.passwordsLogins")
          return {
            ok: true,
            value:
              payload.server === ""
                ? [
                    {
                      email: "user@example.test",
                      host: "vault.bitwarden.com",
                      loginId: "first",
                    },
                    {
                      email: "other@example.test",
                      host: "vault.bitwarden.com",
                      loginId: "second",
                    },
                  ]
                : [],
          }
        if (type === "bitwarden.signInFromPasswords") {
          if (
            payload.server !== "" ||
            payload.loginId !== "first" ||
            "password" in payload
          )
            throw new Error("Unexpected account selection")
          return {
            ok: true,
            value: {
              kind: "secondStep",
              pending: {
                server: "",
                email: "user@example.test",
                methods: ["authenticator"],
              },
            },
          }
        }
        return send(message)
      }
    })
    const page = await extension.openExtensionPage("options.html#onboard")
    page.setDefaultTimeout(5000)
    const fromPasswords = page.getByRole("button", {
      name: "Sign in with Passwords",
    })
    await fromPasswords.waitFor()
    await page.getByRole("button", { name: "Server: bitwarden.com" }).click()
    await page.getByRole("menuitemradio", { name: "bitwarden.eu" }).click()
    await fromPasswords.waitFor({ state: "detached" })
    await page.getByRole("button", { name: "Server: bitwarden.eu" }).click()
    await page.getByRole("menuitemradio", { name: "bitwarden.com" }).click()
    await page.getByRole("menu").waitFor({ state: "detached" })
    await fromPasswords.click()
    const accounts = page.getByRole("menuitem")
    await accounts.first().waitFor()
    expect(await accounts.allTextContents()).toEqual([
      "user@example.test",
      "other@example.test",
    ])
    await page.getByRole("menuitem", { name: "user@example.test" }).click()
    await page.getByRole("button", { name: "Verify and sign in" }).waitFor()
  } finally {
    await extension.close()
  }
})

it("offers vault-specific actions on this site and search results, preserving the chosen subdomain", async () => {
  const extension = await launchExtension()
  try {
    await extension.clearStorage({ appleEnabled: true })
    await extension.context.addInitScript(() => {
      if (location.pathname !== "/popup.html") return
      const runtime = (
        globalThis as unknown as {
          chrome: {
            runtime: {
              sendMessage: (message: {
                type: string
                payload: { site?: string; loginId?: string; vaultId?: string }
              }) => Promise<unknown>
            }
          }
        }
      ).chrome.runtime
      const send = runtime.sendMessage.bind(runtime)
      const logins = ["a.example.test", "b.example.test"].map((host, i) => ({
        id: host,
        host,
        username: "alex",
        title: host,
        canUpdatePassword: !!i,
        hasCode: !!i,
      }))
      const vaults = [
        {
          kind: "apple",
          id: "apple",
          status: "ready",
          label: "Passwords",
          logins,
        },
        {
          kind: "bitwarden",
          id: "bw",
          status: "ready",
          label: "Team",
          logins: [
            {
              id: "office",
              host: "example.test",
              username: "office",
              title: "Portal",
              grouping: { organizationId: "team", collectionIds: [] },
            },
          ],
        },
      ]
      runtime.sendMessage = async (message) => {
        const { type, payload } = message
        if (type === "popup.state")
          return {
            ok: true,
            value: {
              page: { url: "https://example.test", host: "example.test" },
              vaults,
            },
          }
        if (type === "apple.codeAccounts")
          return {
            ok: true,
            value: logins
              .filter((login) => login.hasCode)
              .map(({ username, host }) => ({ username, domain: host })),
          }
        if (type === "popup.details")
          return {
            ok: false,
            code: "apple.passwordMismatch",
            error: "Several logins match this account",
          }
        if (
          [
            "popup.revealPassword",
            "popup.oneTimeCode",
            "popup.transferTargets",
            "popup.pageLink",
          ].includes(type)
        )
          sessionStorage.setItem("unexpectedDetailRequest", type)
        if (type === "popup.search") return { ok: true, value: vaults }
        if (type === "popup.allItems") {
          const retry = sessionStorage.getItem("libraryRequested")
          sessionStorage.setItem("libraryRequested", "true")
          const work = vaults.find((v) => v.id === "bw")
          return {
            ok: true,
            value: [retry ? work : { ...work, logins: [], error: "Offline" }],
          }
        }
        if (type === "popup.groups" && payload.vaultId === "bw")
          return {
            ok: true,
            value: {
              organizations: [{ id: "team", name: "Team" }],
              collections: [
                { id: "shared", organizationId: "team", name: "Shared" },
              ],
              folders: [{ id: "work", name: "Work" }],
            },
          }
        if (
          type === "apple.openPasswordsApp" ||
          type === "popup.copyPassword"
        ) {
          sessionStorage.setItem(type, payload.site ?? payload.loginId ?? "")
          return { ok: true, value: null }
        }
        return send(message)
      }
    })
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(4000)
    await popup.setViewportSize({ width: 380, height: 600 })
    const rightClick = () =>
      popup
        .getByText("b.example.test", { exact: true })
        .click({ button: "right" })
    const menu = popup.getByRole("menu")
    const appleRow = popup.getByText("b.example.test", { exact: true })
    const actions = popup
      .getByRole("button", { name: "Copy password for b.example.test" })
      .locator("..")
    const opacity = () =>
      actions.evaluate((element) => getComputedStyle(element).opacity)
    await appleRow.waitFor()
    // A right-click on This site still offers locations without loading the library.
    await popup.locator('[data-row="bw:office"]').click({ button: "right" })
    await menu.getByRole("menuitem", { name: "Add to collection" }).waitFor()
    if (process.env.KEYWARD_UI_SHOTS_DIR)
      await popup.screenshot({
        path: `${process.env.KEYWARD_UI_SHOTS_DIR}/site-folders.png`,
        animations: "disabled",
      })
    await menu.getByRole("menuitem", { name: "Move to folder" }).click()
    await popup
      .getByRole("dialog")
      .getByRole("button", { name: "Work", exact: true })
      .waitFor()
    await popup.keyboard.press("Escape")
    await popup.getByRole("dialog").waitFor({ state: "hidden" })
    expect(
      await popup.evaluate(() => sessionStorage.getItem("libraryRequested")),
    ).toBeNull()
    await popup.mouse.move(1, 1)
    await expect.poll(opacity).toBe("0")
    await appleRow.hover()
    await expect.poll(opacity).toBe("1")
    await popup.mouse.move(1, 1)
    await expect.poll(opacity).toBe("0")
    await popup.keyboard.press("Tab")
    await appleRow.locator("xpath=ancestor::button").focus()
    await expect.poll(opacity).toBe("1")
    await rightClick()
    await menu
      .getByRole("menuitem", { name: "Copy verification code" })
      .waitFor()
    expect(
      await menu.getByText(/folder|trash|favorites|collection/i).count(),
    ).toBe(0)
    expect(
      await popup.evaluate(() => sessionStorage.getItem("popup.copyPassword")),
    ).toBeNull()
    await menu.getByRole("menuitem", { name: "Copy password" }).click()
    await expect
      .poll(() =>
        popup.evaluate(() => sessionStorage.getItem("popup.copyPassword")),
      )
      .toBe("b.example.test")
    const checkDismissed = async () => {
      await menu.waitFor({ state: "detached" })
      await popup.getByText("a.example.test", { exact: true }).hover()
      await expect.poll(opacity).toBe("0")
      await expect
        .poll(() =>
          actions.evaluate(
            (el) =>
              el.parentElement &&
              getComputedStyle(el.parentElement).backgroundColor,
          ),
        )
        .toBe("rgba(0, 0, 0, 0)")
    }
    await checkDismissed()
    await rightClick()
    await menu.waitFor()
    await popup.keyboard.press("Escape")
    await checkDismissed()
    await rightClick()
    await menu.waitFor()
    await popup.mouse.click(6, 350)
    await checkDismissed()
    await popup.getByRole("tab", { name: "Bitwarden" }).click()
    await popup.getByText("Couldn't load").waitFor()
    await popup.getByRole("button", { name: "Try again" }).click()
    await popup.locator('[data-row="bw:office"]').waitFor()
    const passwords = popup.getByRole("tab", { name: "Passwords" })
    await passwords.click()
    await appleRow.waitFor()
    expect(await popup.getByText(/This site ·/).count()).toBe(0)
    await passwords.press("ArrowDown")
    expect(
      await popup.locator("[data-row]:focus").getAttribute("data-row"),
    ).toBe("apple:a.example.test")
    const mainMenu = popup.getByRole("button", { name: "Keyward menu" })
    if (process.env.KEYWARD_UI_SHOTS_DIR)
      await popup
        .getByText("Copied", { exact: true })
        .waitFor({ state: "hidden", timeout: 8000 })
    await popup
      .getByRole("button", { name: "Lock all" })
      .click({ button: "right" })
    await menu.getByRole("menuitem", { name: "Lock Passwords" }).waitFor()
    await menu.getByRole("menuitem", { name: "Lock Team" }).waitFor()
    await popup.keyboard.press("Escape")
    await menu.waitFor({ state: "hidden" })
    await mainMenu.click()
    await menu.getByRole("menuitem", { name: "Rules for this site" }).waitFor()
    expect(await menu.getByRole("menuitem").allTextContents()).toEqual([
      "Recently used",
      "Rules for this site",
      "Open in a window",
      "Open Passwords App",
    ])
    if (process.env.KEYWARD_UI_SHOTS_DIR)
      await popup.screenshot({
        path: `${process.env.KEYWARD_UI_SHOTS_DIR}/main-menu.png`,
        animations: "disabled",
      })
    await popup.keyboard.press("Escape")
    await menu.waitFor({ state: "hidden" })
    await expect
      .poll(() =>
        mainMenu.evaluate((button) => button === document.activeElement),
      )
      .toBe(true)
    await popup.keyboard.press("Enter")
    await menu.getByRole("menuitem", { name: "Open Passwords App" }).click()
    await expect
      .poll(() =>
        popup.evaluate(() => sessionStorage.getItem("apple.openPasswordsApp")),
      )
      .toBe("")
    await popup
      .getByText("a.example.test", { exact: true })
      .click({ button: "right" })
    await menu.getByRole("menuitem", { name: "View details" }).waitFor()
    expect(await menu.getByRole("menuitem", { name: "Edit" }).count()).toBe(0)
    await popup.keyboard.press("Escape")
    await popup.getByRole("searchbox").fill("example.test")
    await rightClick()
    await menu.getByRole("menuitem", { name: "Open in Passwords App" }).click()
    await expect
      .poll(() =>
        popup.evaluate(() => sessionStorage.getItem("apple.openPasswordsApp")),
      )
      .toBe("b.example.test")
    await rightClick()
    await menu.getByRole("menuitem", { name: "View details" }).click()
    const openInApp = popup.getByRole("button", {
      name: "Open in Passwords App",
    })
    await openInApp.waitFor()
    await popup.getByText("alex", { exact: true }).waitFor()
    await popup.getByRole("button", { name: "Copy website" }).waitFor()
    expect(await popup.getByText(/Couldn't match the password/).count()).toBe(0)
    expect(
      await popup
        .getByRole("button", {
          name: /password$|verification code|^Edit$|More actions/i,
        })
        .count(),
    ).toBe(0)
    expect(
      await popup.evaluate(() =>
        sessionStorage.getItem("unexpectedDetailRequest"),
      ),
    ).toBeNull()
    if (process.env.KEYWARD_UI_SHOTS_DIR)
      await popup.screenshot({
        path: `${process.env.KEYWARD_UI_SHOTS_DIR}/passwords-summary.png`,
        animations: "disabled",
      })
    await popup.evaluate(() =>
      sessionStorage.removeItem("apple.openPasswordsApp"),
    )
    await openInApp.click()
    await expect
      .poll(() =>
        popup.evaluate(() => sessionStorage.getItem("apple.openPasswordsApp")),
      )
      .toBe("b.example.test")
    // Opening Passwords returns the popup to the selected site's search.
    expect(await popup.getByRole("searchbox").inputValue()).toBe(
      "b.example.test",
    )
    await rightClick()
    await menu.getByRole("menuitem", { name: "Edit", exact: true }).click()
    await popup.getByText("Edit login", { exact: true }).waitFor()
    await popup.close()
  } finally {
    await extension.close()
  }
})

it("distinguishes locked vaults with the same email and keeps the menu focused on available actions", async () => {
  const extension = await launchExtension()
  try {
    await extension.context.addInitScript(() => {
      if (location.pathname !== "/popup.html") return
      const { runtime } = (
        globalThis as unknown as {
          chrome: {
            runtime: {
              sendMessage: (message: {
                type: string
                payload?: { vaultId?: string }
              }) => Promise<unknown>
            }
          }
        }
      ).chrome
      const send = runtime.sendMessage.bind(runtime)
      const email = "alex@example.com"
      const vaults = [
        {
          kind: "apple",
          id: "apple",
          status: "ready",
          label: "Passwords",
          logins: [
            {
              id: "work",
              username: "alex@example.com",
              title: "example.com",
              host: "example.com",
            },
          ],
        },
        ...["bitwarden.com", "vault.studio.example"].map((server) => ({
          kind: "bitwarden",
          id: server,
          status: "ready",
          label: [email, server].join(" · "),
          labelLines: [email, server],
          logins: [],
        })),
      ]
      // Hold the initial reply so the first paint cannot race the layout assertion.
      const initialState = new Promise<void>((resolve) => {
        window.addEventListener("showVaults", () => resolve(), { once: true })
      })
      runtime.sendMessage = async (message) => {
        if (message.type === "popup.lock") {
          const item = vaults.find((v) => v.id === message.payload?.vaultId)
          if (item) item.status = "locked"
          return { ok: true, value: null }
        }
        if (message.type === "popup.lockAll") {
          for (const vault of vaults) {
            vault.status = "locked"
            vault.logins = []
          }
          return { ok: true, value: null }
        }
        if (message.type === "popup.state") {
          await initialState
          return {
            ok: true,
            value: {
              page: { host: "example.com", url: "https://example.com" },
              vaults,
            },
          }
        }
        return send(message)
      }
    })
    for (const theme of ["dark", "light"]) {
      await extension.clearStorage({
        language: "zh-CN",
        theme,
        appleEnabled: true,
      })
      const popup = await extension.openExtensionPage("popup.html")
      popup.setDefaultTimeout(4000)
      await popup.setViewportSize({ width: 380, height: 600 })
      const shot = async (name: string) => {
        if (process.env.KEYWARD_UI_SHOTS_DIR)
          await popup.screenshot({
            path: `${process.env.KEYWARD_UI_SHOTS_DIR}/${name}-${theme}.png`,
            animations: "disabled",
          })
      }
      const trigger = popup.getByRole("button", { name: "Keyward 菜单" })
      const lockAll = popup.getByRole("button", { name: "全部锁定" })
      const generator = popup.locator("footer > button").first()
      await generator.waitFor({ state: "attached" })
      expect(await generator.isVisible()).toBe(false)
      await popup.evaluate(() => window.dispatchEvent(new Event("showVaults")))
      await lockAll.waitFor()
      const generatorCenter = () =>
        generator.evaluate((button) => {
          const bounds = button.getBoundingClientRect()
          return bounds.left + bounds.width / 2
        })
      await generator.waitFor()
      expect(await generatorCenter()).toBeLessThan(100)
      await trigger.click()
      await popup.getByRole("menuitem", { name: "当前网站规则" }).hover()
      await shot("ready-menu")
      await popup.keyboard.press("Escape")
      await popup.getByRole("menu").waitFor({ state: "hidden" })
      for (const server of ["bitwarden.com", "vault.studio.example"]) {
        await lockAll.click({ button: "right" })
        await popup.getByRole("menuitem").filter({ hasText: server }).click()
        await popup.getByRole("menu").waitFor({ state: "hidden" })
      }
      await popup.getByRole("tab", { name: "Bitwarden" }).click()
      await popup
        .getByRole("button", {
          name: "解锁 Bitwarden bitwarden.com alex@example.com",
        })
        .waitFor()
      expect(await popup.getByText("没有已解锁的密码库。").count()).toBe(0)
      expect(await popup.getByText("全部账号").count()).toBe(0)
      await popup.mouse.move(0, 0)
      await shot("locked-bitwarden")
      await lockAll.click()
      // A locked provider already has the unlock heading before the other vault finishes locking.
      await lockAll.waitFor({ state: "detached" })
      await popup.getByRole("heading", { name: "解锁密码库" }).waitFor()
      expect(await generatorCenter()).toBeCloseTo(190, 0)
      for (const server of ["bitwarden.com", "vault.studio.example"]) {
        await popup
          .getByRole("button", {
            name: `解锁 Bitwarden ${server} alex@example.com`,
          })
          .waitFor()
      }
      expect(
        await popup.getByRole("button", { name: "全部锁定" }).count(),
      ).toBe(0)
      expect(
        await popup.getByRole("button", { name: "添加条目" }).count(),
      ).toBe(0)
      await popup.getByRole("button", { name: "设置", exact: true }).waitFor()
      await popup
        .getByRole("button", { name: "在独立窗口打开", exact: true })
        .hover()
      expect(await trigger.count()).toBe(0)
      await shot("locked-actions")
      await popup.mouse.move(0, 0)
      await shot("choose-vault")
      await popup.close()
    }
  } finally {
    await extension.close()
  }
})

it("starts a fresh all-vault search and only folds matching passwords on request", async () => {
  const extension = await launchExtension()
  try {
    await extension.clearStorage({ appleEnabled: true })
    await extension.context.addInitScript(() => {
      if (location.pathname !== "/popup.html") return
      const runtime = (
        globalThis as unknown as {
          chrome: {
            runtime: {
              sendMessage: (message: { type: string }) => Promise<unknown>
            }
          }
        }
      ).chrome.runtime
      const send = runtime.sendMessage.bind(runtime)
      let comparisons = 0
      runtime.sendMessage = async (message) => {
        if (message.type === "popup.takeView")
          return {
            ok: true,
            value: { name: "main", fresh: true, focusSearch: true },
          }
        if (message.type === "popup.compareSite")
          return { ok: true, value: ++comparisons === 1 ? "different" : "same" }
        if (message.type === "popup.state")
          return {
            ok: true,
            value: {
              page: { url: "https://example.test", host: "example.test" },
              vaults: ["apple", "bitwarden"].map((kind) => ({
                kind,
                id: kind,
                status: "ready",
                label: kind,
                logins: [
                  {
                    id: kind,
                    username: "alex",
                    title: "example.test",
                    host: "example.test",
                  },
                ],
              })),
            },
          }
        return send(message)
      }
    })
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(4000)
    await popup.setViewportSize({ width: 380, height: 600 })
    const rows = popup.locator("[data-row]")
    await expect.poll(() => rows.count()).toBe(2)
    expect(
      await popup
        .locator("input[type=search]")
        .evaluate((input) => input === document.activeElement),
    ).toBe(true)
    await popup.getByRole("button", { name: "Compare passwords" }).click()
    await popup.getByText("Different passwords · Recheck").waitFor()
    expect(await rows.count()).toBe(2)
    await popup.getByText("Different passwords · Recheck").click()
    await expect.poll(() => rows.count()).toBe(1)
    if (process.env.KEYWARD_UI_SHOTS_DIR)
      await popup.screenshot({
        path: `${process.env.KEYWARD_UI_SHOTS_DIR}/same-account.png`,
      })
    await popup.getByText("Identical · Show all").click()
    await expect.poll(() => rows.count()).toBe(2)
  } finally {
    await extension.close()
  }
})

it("keeps the Passwords removal row and Bitwarden position while rechecking setup on return", async () => {
  const extension = await launchExtension()
  try {
    await extension.clearStorage({ appleEnabled: true })
    await extension.context.addInitScript(() => {
      if (location.pathname !== "/options.html") return
      const runtime = (
        globalThis as unknown as {
          chrome: {
            runtime: {
              sendMessage: (message: { type: string }) => Promise<unknown>
              getPlatformInfo: () => Promise<{ os: string }>
            }
          }
        }
      ).chrome.runtime
      runtime.getPlatformInfo = async () => ({ os: "mac" })
      const send = runtime.sendMessage.bind(runtime)
      let checks = 0
      runtime.sendMessage = async (message) => {
        if (message.type !== "apple.checkSetup") return send(message)
        checks++
        if (checks > 1) {
          document.documentElement.dataset.rechecking = "true"
          await new Promise((resolve) =>
            window.addEventListener("finishCheck", resolve, { once: true }),
          )
        }
        return { ok: true, value: { reached: true } }
      }
    })
    const page = await extension.openExtensionPage("options.html#vaults")
    const removal = page.getByRole("button", { name: "Remove the setup" })
    const bitwarden = page.getByText("Bitwarden", { exact: true }).first()
    await removal.waitFor()
    const top = () =>
      bitwarden.evaluate((node) => node.getBoundingClientRect().top)
    const y = await top()
    await page.locator('a[href="#general"]').click()
    await removal.waitFor({ state: "detached" })
    await page.locator('a[href="#vaults"]').click()
    await page.waitForSelector("html[data-rechecking]")
    await bitwarden.waitFor()
    expect(await removal.isVisible()).toBe(true)
    expect(await top()).toBe(y)
    await page.evaluate(() => window.dispatchEvent(new Event("finishCheck")))
    await removal.click()
    await expect.poll(top).toBeGreaterThan(y)
  } finally {
    await extension.close()
  }
})
